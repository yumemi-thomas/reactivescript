# S-module-component-props — component props across modules

Rules exercised: RG-4e, MO-3, MO-11c, R-f-5, RG-7b.

## Modules

```rx
-- module: ./types.rx
export type Icon = Component<{ size: number }>
export type Slots = { icon?: Icon; title: string }
```

```rx
-- module: ./card.rx
import type { Slots } from "./types.rx"
export context tone: string
export component Card(props: Slots) {
  provide tone = "+"
  <div>{if props.icon { <b><props.icon size={2} /></b> } else { <i>none</i> }} {props.title}</div>
}
export component Bare(props: Slots) {
  <p><props.icon size={1} /></p>
}
export component Quiet(props: Slots) {
  errored fallback(e) { <p>failed</p> } { <Bare {...props} /> }
}
```

`Card`'s signature says it applies its icon under a provision of `tone`,
`Bare`'s with nothing above it, `Quiet`'s under a boundary.

## Program

```rx
import { Card, Bare, tone } from "./card.rx"

component Star(props: { size: number }) { <i>*{props.size}{use tone}</i> }
component Dot(props: { size: number }) { <i>o{props.size}</i> }
export default component App() {
  source on := true
  <main>
    <Card title="a" />
    <Card icon={on ? Star : Dot} title="b" />
    <Bare icon={Dot} title="c" />
  </main>
}
```

## Frames

| instant | action                 | frame                    |
| ------- | ---------------------- | ------------------------ |
| 0       | mount                  | `none a*2+ bo1`          |
| 1       | handler `on := false`  | `none ao2 bo1`           |

## Rejected variants

```rx
-- reject: CONTEXT_NOT_FOUND
import { Bare, tone } from "./card.rx"
component Star(props: { size: number }) { <i>*{props.size}{use tone}</i> }
export default component App() { <Bare icon={Star} title="c" /> }
```

```rx
-- reject: UNHANDLED_FAILURE
import pure { fetch } from "./prelude"
import { Card } from "./card.rx"
component Note(props: { size: number }) {
  text = await fetch("note")
  <i>{text}{props.size}</i>
}
export default component App() { <Card icon={Note} title="c" /> }
```

```rx
-- accept
import pure { fetch } from "./prelude"
import { Quiet } from "./card.rx"
component Note(props: { size: number }) {
  text = await fetch("note")
  <i>{text}{props.size}</i>
}
export default component App() { <Quiet icon={Note} title="c" /> }
```

```rx
-- reject: COMPONENT_AS_VALUE
import type { Slots } from "./types.rx"
component Star(props: { size: number }) { <i>*{props.size}</i> }
component Mine(props: Slots) { <p>{props.icon}</p> }
export default component App() { <Mine icon={Star} title="c" /> }
```
