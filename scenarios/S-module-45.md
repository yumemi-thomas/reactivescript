# S-module-45 — view props declared in other files

Rules MO-3, MO-5, MO-6, MO-9, MO-11k, TY-3. A type-only barrel can
participate in render-prop checking without loading a value module.
Only explicitly typed render props are callable as view lambdas.

## Modules

```rx
-- module: ./types/slot.rx
export type Body<T> = (item: T) => View
```

```rx
-- module: ./types/options.rx
import type { Body as ShowItem } from "./slot"
export type Options<T> = { children: ShowItem<T>; text: T }
```

```rx
-- module: ./types/index.rx
export type { Options as Props } from "./options"
```

```rx
-- module: ./decoration.d.rx
export type Decorations = { header: (count: number) => View }
```

```rx
-- module: ./card.rx
import type { Props as CardProps } from "./types"
import type { Decorations } from "./decoration.js"
export component Card<T extends string>(p: CardProps<T> & Decorations) {
  <article>{p.header(p.text.length)}{p.children(p.text)}</article>
}
```

## Program

```rx
import { Card } from "./card"
export default component App() {
  <Card text="leaf">
    {view header (count) { <h2>{count}</h2> }}
    {view (item) { <small>{item.toUpperCase()}</small> }}
  </Card>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `4LEAF` |

## Rejected variants

```rx
-- reject: VIEW_FN_EXPECTED
import { Card } from "./card"
export default component App() { <Card text="a">{view header (n) { <i>{n}</i> }}static</Card> }
```

```rx
-- types: TS2339
import { Card } from "./card"
export default component App() {
  <Card text="a">{view header (n) { <i>{n.toUpperCase()}</i> }}{view (s) { <i>{s}</i> }}</Card>
}
```
