# S-region-21 — optional component props: tested for presence, absent ones render nothing

Rules exercised: RG-4e, R-f-5, CN-3d.

## Program

```rx
import pure { fetch } from "./prelude"
component Star() { <i>*</i> }
component Note() {
  text = await fetch("note")
  <i>{text}</i>
}
component Badge(props: { icon?: Component; label: string }) {
  <p>{if props.icon { errored fallback(e) { <b>failed</b> } { <span><props.icon /></span> } }}{props.label}</p>
}
component Plain(props: { icon?: Component }) {
  <p>[<props.icon />]</p>
}
component Dot(props: { size?: number }) { <i>o{props.size}</i> }
component Pick({ icon: Icon = Dot }: { icon?: Component<{ size: number }> }) {
  source size := 1
  <button onClick={() => { size := size + 1 }}><Icon size={size} /></button>
}
component Mark({ icon: Icon }: { icon?: Component }) {
  <p>{!Icon ? "n" : "y"}<Icon /></p>
}
export default component App() {
  source starred := true
  loading fallback { <p>loading</p> } {
    <Badge label="a" />
    <Badge icon={starred ? Star : Note} label="b" />
    <Plain />
    <Plain icon={Star} />
    <Mark />
    <Mark icon={Star} />
    <Pick />
    <Pick icon={Star} />
  }
}
```

## Frames

| instant | action                        | frame                                    |
| ------- | ----------------------------- | ---------------------------------------- |
| 0       | mount                         | `a*b[][*]ny*o1*`                         |
| 1       | handler `starred := false`    | `a*b[][*]ny*o1*`                         |
| 2       | resolve "note" "hi"           | `ahib[][*]ny*o1*`                        |

An optional `Component` prop may be tested for presence (`if props.icon`,
`!Icon`, `props.icon != null`, RG-4e): the test reads only whether one was passed, so it
applies nothing, and what `Note` lets out is checked inside `Badge`'s
`errored`, where it is applied, not at the test. An absent one applied,
`<props.icon />`, renders nothing (`Plain`, `Mark`).

`Pick` names a default: `Icon` is one of the components its equation picks
from, each checked where `<Icon />` applies it.

## Rejected variants

```rx
-- reject: COMPONENT_AS_VALUE
component Star() { <i>*</i> }
component Badge(props: { icon?: Component }) {
  <p>{if props.icon == Star { <props.icon /> }}</p>
}
export default component App() {
  <Badge icon={Star} />
}
```

A condition may test only whether the prop was passed (`props.icon`,
`!props.icon`, `props.icon != null`); comparing it with a component reads
it as a value.

```rx
-- accept
component Star() { <i>*</i> }
component Dot() { <i>o</i> }
export default component App() {
  source on := true
  Icon = on ? Star : Dot
  <button onClick={() => { on := !on }}><Icon /></button>
}
```

An equation may pick one of the components it names, in any block.

```rx
-- reject: UNHANDLED_FAILURE
import pure { fetch } from "./prelude"
component Star() { <i>*</i> }
component Dot() { <i>o</i> }
component Badge(props: { icon?: Component }) {
  <p>{if props.icon { errored fallback(e) { <b>failed</b> } { <span><props.icon /></span> } }}</p>
}
export default component App() {
  dark = await fetch("dark")
  <Badge icon={dark ? Star : Dot} />
}
```

A test reads which component was given: what the choice itself can fail
with, `dark` here, is met at `if props.icon`, outside the boundary.

```rx
-- types: TS2322
component Star(props: { size: number }) { <i>{props.size}</i> }
component Badge(props: { icon?: Component<{ size: number }> }) { <p><props.icon size="big" /></p> }
export default component App() { <Badge icon={Star} /> }
```

```rx
-- types: TS2322
component Star(props: { size: number }) { <i>{props.size}</i> }
component Badge(props: { icon: Component<{ label: string }> }) { <p><props.icon label="a" /></p> }
export default component App() { <Badge icon={Star} /> }
```

```rx
-- types: TS2322
component Star() { <i>*</i> }
component Badge(props: { icon: Component }) { <p><props.icon size={1} /></p> }
export default component App() { <Badge icon={Star} /> }
```

The props of `Component<P>` are checked where it is applied and where one is
given; a bare `Component` takes none.

```rx
-- accept
component Star(props: { pick: (n: number) => number; children: View }) { <i>{props.pick(1)}{props.children}</i> }
component Dot(props: { children: View }) { <i>{props.children}</i> }
component Badge(props: { icon: Component<{ pick: (n: number) => number; children: View }>; on: boolean; name?: string }) {
  Icon = props.on ? props.icon : Dot
  <p>{if props.name { <Icon pick={n => n + 1}>{props.name.length}</Icon> }}</p>
}
export default component App() { <Badge icon={Star} on={true} name="n" /> }
```
