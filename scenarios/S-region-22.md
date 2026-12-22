# S-region-22 — component props in rows, under a key, with children, and chosen by an answer

Rules exercised: RG-4e, RG-2e, RG-4b, RG-4c, CN-3d.

## Program

```rx
import pure { fetch } from "./prelude"
component Star(props: { n: number }) { <i>*{props.n}</i> }
component Dot(props: { n: number }) { <i>o{props.n}</i> }
component List(props: { icon?: Component<{ n: number }>; big: boolean }) {
  source xs := [1, 2]
  <u>{for x in xs { Mark = props.big ? props.icon : Dot
    <b><Mark n={x} /></b> }}{if props.icon != null && props.big { Icon = props.icon
    <Icon n={9} /> }}</u>
}
component Count(props: { n: number }) {
  source c := peek(props.n)
  <i>{props.n}:{c}</i>
}
component Page(props: { body: Component<{ n: number }>; id: number }) {
  <u><props.body n={props.id} />/<props.body key={props.id} n={props.id} /></u>
}
component Box(props: { children: View; lead: string }) { <b>{props.lead}{props.children}</b> }
component Wrapped({ wrap: Wrap, ...rest }: { wrap: Component<{ children: View; lead: string }>; lead: string }) {
  <u><Wrap {...rest}><i>in</i></Wrap></u>
}
component Late() {
  kind = await fetch("kind")
  Icon = kind == "star" ? Star : Dot
  <u><Icon n={0} /></u>
}
export default component App() {
  source big := true
  source id := 1
  <main>
    <List icon={Star} big={big} />
    <Page body={Count} id={id} />
    <Wrapped wrap={Box} lead="-" />
    {errored fallback(e) { <p>failed</p> } { loading fallback { <u>…</u> } { <Late /> } }}
  </main>
}
```

## Frames

| instant | action                 | frame                              |
| ------- | ---------------------- | ---------------------------------- |
| 0       | mount                  | `*1*2*91:1/1:1-in…`                |
| 1       | handler `big := false` | `o1o21:1/1:1-in…`                  |
| 2       | handler `id := 2`      | `o1o22:1/2:2-in…`                  |
| 3       | resolve "kind" "star"  | `o1o22:1/2:2-in*0`                 |

The component a row, a branch or a key applies follows what the value names.
At instant 2 the page without a `key` keeps its `source`, and the one with
`key={props.id}` starts afresh (RG-2e). `{...rest}` and the children reach the
component as they would by its name. `Late` waits for the answer that says
which component it is, under the `loading` around it.
