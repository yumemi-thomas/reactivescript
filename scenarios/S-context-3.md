# S-context-3 — a rest binding excludes the children a provider renders

RG-4b, RG-7b, MO-3. Reading options to construct a provision does not
read the children removed from those options. The importing component
can rely on the provision when it supplies children.

## Modules

```rx
-- module: ./panel.rx
context tone: string
export component Label() { <b>{use tone}</b> }
export component Panel(props: { children?: View; tone: string }) {
  { children, ...options } = props
  provide tone = options.tone
  <div>{children}</div>
}
```

## Program

```rx
import { Panel, Label } from "./panel.rx"
export default component App() {
  <Panel tone="blue"><Label /></Panel>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `blue` |

## Rejected variants

Removing another field leaves the children in the rest object. A sibling
outside the panel still needs its own provider.

```rx
-- reject: CONTEXT_NOT_FOUND
import { Label } from "./panel.rx"
component Forward(props: { children?: View; tone: string }) {
  { tone, ...rest } = props
  <div>{rest.children}</div>
}
export default component App() {
  <Forward tone="blue"><Label /></Forward>
}
```
