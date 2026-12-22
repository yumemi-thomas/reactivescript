# S-region-20 — component props: a component passed to an .rx component, applied where it renders

Rules exercised: RG-4e, RG-4c, RG-7b, R-f-5, MO-3.

## Program

```rx
import pure { fetch } from "./prelude"
context tone: string

component Star() { <i>*{use tone}</i> }
component Dot() { <i>o{use tone}</i> }
component Note() {
  text = await fetch("note")
  <i>{text}</i>
}
component Button(props: { icon: Component; label: string }) {
  provide tone = "!"
  errored fallback(e) { <b>failed</b> } {
    <button><props.icon /> {props.label}</button>
  }
}
component Card({ icon: Icon, title }: { icon: Component; title: string }) {
  provide tone = "+"
  <div><Icon /> {title}</div>
}
component Panel(props: { icon: Component }) {
  <section><Button icon={props.icon} label="panel" /></section>
}
export default component App() {
  source starred := true
  loading fallback { <p>loading</p> } {
    <Button icon={starred ? Star : Dot} label="go" />
    <Card icon={Star} title="card" />
    <Panel icon={Note} />
  }
}
```

## Frames

| instant | action                        | frame                                    |
| ------- | ----------------------------- | ---------------------------------------- |
| 0       | mount                         | `loading`                                |
| 1       | resolve "note" "hi"           | `*! go*+ cardhi panel`                   |
| 2       | handler `starred := false`    | `o! go*+ cardhi panel`                   |

`Button` applies the component it is given where it reads `props.icon`
(RG-4e), so `Star` reads the `tone` that `Button` provides there, and
`Card`'s reads `Card`'s, though `<App>` names both. A
`? :` passes either component: both are checked, and the applied one
follows `starred` (instant 2). `Panel` passes its own component prop on, and
`Note`'s fetch is held by the `loading` above `<App>`'s applications: what
`Note` lets out is checked where `Button` applies it, inside `Button`'s
`errored` (R-f-5).

## Rejected variants

```rx
-- reject: UNHANDLED_FAILURE
import pure { fetch } from "./prelude"
component Note() {
  text = await fetch("note")
  <i>{text}</i>
}
component Card(props: { icon: Component }) { <div><props.icon /></div> }
export default component App() {
  errored fallback(e) { <p>failed</p> } { <p>top</p> }
  <Card icon={Note} />
}
```

What a component value lets out is checked where the receiver applies it:
nothing above `<props.icon />` in `Card`, or above `<Card>`, discharges
`Note`'s `Error`.

```rx
-- reject: CONTEXT_NOT_FOUND
context tone: string
component Star() { <i>*{use tone}</i> }
component Card(props: { icon: Component }) { <div><props.icon /></div> }
component Button(props: { icon: Component }) {
  provide tone = "!"
  <button>{props.icon ? "x" : "y"}</button>
}
export default component App() {
  <Card icon={Star} />
}
```

The provision a component value finds is the receiver's, where it applies
the value: `Card` provides no `tone`. (`Button` only tests whether one was
passed, which applies nothing there.)

```rx
-- reject: COMPONENT_AS_VALUE
component Star() { <i>*</i> }
component Card(props: { icon: Component }) { <p>{props.icon}</p> }
export default component App() {
  <Card icon={Star} />
}
```

A component prop is applied, `<props.icon />`, or passed on to another
`Component` prop; read as a value it would show a function.

```rx
-- reject: UNKNOWN_COMPONENT
component Star() { <i>*</i> }
component Card(props: { icon }) { <p><props.icon /></p> }
export default component App() {
  <Card icon={Star} />
}
```

A prop is applied only when the props' type declares it `Component`
(RG-4e): `{ icon: Component }`.

```rx
-- reject: COMPONENT_AS_VALUE
component Star() { <i>*</i> }
component Card(props: { label: string }) { <p>{props.label}</p> }
export default component App() {
  <Card label={Star} />
}
```

A component is a value only for a prop declared `Component` (RG-4e,
MO-11c).

```rx
-- reject: UNKNOWN_COMPONENT
import { icons } from "./icons"
component Card(props: { icon: Component }) { <p><props.icon /></p> }
export default component App() {
  <Card icon={icons.star} />
}
```

What a value from JavaScript would render is checked nowhere, so a
`Component` prop takes only what names a component.

```rx
-- reject: UNHANDLED_FAILURE
import pure { fetch } from "./prelude"
component Note() {
  text = await fetch("note")
  <i>{text}</i>
}
component Card(props: { icon: Component; title: string }) {
  errored fallback(e) { <p>failed</p> } { <b>{props.title}</b> }
  <props.icon />
}
component Panel(props: { icon: Component; title: string }) { <section><Card {...props} /></section> }
export default component App() {
  <Panel icon={Note} title="t" />
}
```

`{...props}` gives on the components among them: `Note` is applied where
`Card` applies its icon, not where it shows its title.

```rx
-- accept
import pure { fetch } from "./prelude"
component Note() {
  text = await fetch("note")
  <i>{text}</i>
}
component Card(props: { icon: Component; title: string }) {
  errored fallback(e) { <p>failed</p> } { <props.icon /> }
  <b>{props.title}</b>
}
component Panel({ title, ...rest }: { icon: Component; title: string }) { <section><Card {...rest} title={title} /></section> }
export default component App() {
  <Panel icon={Note} title="t" />
}
```

```rx
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
component Star(props: { size: number }) { <i>{props.size}</i> }
component Card(props: { icon: Component<{ size: number; pick: () => void }> }) {
  source n := 0
  <p><props.icon size={n} pick={() => { n := n + 1 }} /></p>
}
export default component App() { <Card icon={Star} /> }
```

Which component `<props.icon>` is, `Card` cannot know, so what it gives it is
read as a JavaScript component's props are: a closure is a handler's by its
name, `onPick`.

```rx
-- reject: UNKNOWN_COMPONENT
component Star() { <i>*</i> }
component Card({ icon }: { icon: Component }) { <p><icon /></p> }
export default component App() { <Card icon={Star} /> }
```

`<icon>` is an HTML element: a component is applied by a capital name,
`{ icon: Icon }`.

```rx
-- accept
component Card({ title }: { title: string }) { <p><title>{title}</title></p> }
export default component App() { <Card title="t" /> }
```
