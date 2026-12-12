# S-context-2 — a provider owns its descendants, including forwarded children

Rules RG-4c, RG-7b, SV-3. A toolbar may forward children through a prop spread. A provider in one branch must leave the following siblings with their original context, even if an equation reads the children before the provision in source order.

## Program

```rx
context tone: string = "free"
source active := "locked"
component Child() { <b>{use tone}</b> }
component Slot(props: { children?: View }) { <i>{props.children}</i> }
component Locked(props: { children?: View }) {
  { children } = props
  provide tone = active
  <section>{children}</section>
}
component Forward(props: { children?: View }) {
  <Slot {...props} />
}
export default component App() {
  <Locked><Forward><Child /></Forward></Locked>
  <Child />
  <Forward {...{}} />
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `lockedfree` |
| 1 | handler `active := "busy"` | `busyfree` |
