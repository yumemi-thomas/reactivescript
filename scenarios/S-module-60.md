# S-module-60 — an imported name binds one thing in its module

Rules: MO-1f, MO-1a, MO-8, E-7.

## Modules

```rx
-- module: ./a.rx
export type Item = { id: number }
export fn label(n: number) => "a" + n
export fn badge(n: number) => "!" + n
```

```rx
-- module: ./b.rx
export type Item = { name: string }
export fn label(n: number) => "b" + n
```

```rx
-- module: ./tags.d.rx
export pure fn label(n: number): string
export pure fn shout(s: string): string
```

A module imports a name into one module-wide binding. JavaScript allows one
binding per name in a module: two imports of `label` — from two modules,
from one module twice, as a default and a named import, from a `.rx` and
from a JS module — would compile to two `const` declarations of the same
name, a SyntaxError when the module loads. A top-level declaration (a
source, an equation, a function, a component, a context, an error class, a
type) with an imported name is the same collision. Both are
`DUPLICATE_DECLARATION` under MO-1f, in either order. What is legal stays
legal: one export under two local names, distinct aliases of the same name
from two modules, a type and a value of different names, and a forwarded
name (`export { … } from`) that binds nothing locally.

## Program

```rx
import { label, label as tag, badge } from "./a.rx"
import { label as bLabel } from "./b.rx"
import type { Item } from "./a.rx"
import type { Item as Named } from "./b.rx"
export { badge as mark } from "./a.rx"
export default component App() {
  it: Item = { id: 1 }
  nm: Named = { name: "n" }
  <p>{label(it.id)} {tag(2)} {bLabel(3)} {badge(4)} {nm.name}</p>
}
```

## Frames

| instant | action | frame | effect / probe verdicts |
| ------- | ------ | ----- | ----------------------- |
| 0 | mount | `a1 a2 b3 !4 n` | |

## Rejected variants

```rx
-- reject: DUPLICATE_DECLARATION
import { label } from "./a.rx"
import { label } from "./b.rx"
export default component App() {
  <p>{label(1)}</p>
}
```

The same name from two `.rx` modules: before MO-1f this checked and
emitted `const v$label` twice.

```rx
-- reject: DUPLICATE_DECLARATION
import { label } from "./a.rx"
import { label as label } from "./a.rx"
export default component App() {
  <p>{label(1)}</p>
}
```

The same export twice under one name.

```rx
-- reject: DUPLICATE_DECLARATION
import { shout as label } from "./tags.js"
import { label } from "./a.rx"
export default component App() {
  <p>{label(1)}</p>
}
```

A JS module's declared name and an `.rx` export, through an alias.

```rx
-- reject: DUPLICATE_DECLARATION
import label from "./tags.js"
import { label } from "./a.rx"
export default component App() {
  <p>{label(1)}</p>
}
```

A default import and a named import.

```rx
-- reject: DUPLICATE_DECLARATION
import { label } from "./tags.js"
fn label(n: number) => "local" + n
export default component App() {
  <p>{label(1)}</p>
}
```

A local function after a JS import: before MO-1f only an `.rx` import's name
was refused here.

```rx
-- reject: DUPLICATE_DECLARATION
fn label(n: number) => "local" + n
import { label } from "./a.rx"
export default component App() {
  <p>{label(1)}</p>
}
```

The declaration first.

```rx
-- reject: DUPLICATE_DECLARATION
import type { Item } from "./a.rx"
import type { Item } from "./b.rx"
export default component App() {
  it: Item = { id: 1 }
  <p>{it.id}</p>
}
```

Two type-only imports of one name: two meanings of `Item`.

```rx
-- reject: DUPLICATE_DECLARATION
import type { Item } from "./a.rx"
type Item = { id: string }
export default component App() {
  <p>x</p>
}
```

A local type with an imported type's name.

```rx
-- reject: DUPLICATE_DECLARATION
import { label } from "./a.rx"
context label: number = 1
export default component App() {
  <p>{label(1)}</p>
}
```

A context with an imported name.
