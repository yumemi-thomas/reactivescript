# S-seed-peek-setup-4 — a waiting setup call's arguments, evaluated as written

Rules exercised: E-4, MO-10.

## Modules

```rx
-- module: ./prims.d.rx
export pure fn createBox<T>(initial: T): { value: T } instantiates
```

## Program

```rx
import { createBox } from "./prims.js"
component Editor(props: { name: string }) {
  boom = () => fail("ran " + props.name)
  q = { get: () => props.name, other: () => "x" }
  r = q
  g = r.get
  f = () => props.name
  h = () => "other"
  source live := true
  pick = live ? f : h
  run = (k) => k()
  one = createBox(peek(false ? boom() : "safe"))
  two = createBox(peek(live || boom()))
  three = createBox(peek(g()))
  four = createBox(peek(pick()))
  five = createBox(peek(run(() => props.name)))
  six = createBox(peek([f, h][0]()))
  <p>{one.value}/{two.value}/{three.value}/{four.value}/{five.value}/{six.value}</p>
  <i>{props.name}</i>
}
component Page() {
  source id := 1
  profile = await fetch("profile:" + id)
  <Editor name={profile} />
}
export default component App() {
  errored fallback(e) { <p>{e.message}</p> } {
    loading fallback { <p>loading</p> } { <Page /> }
  }
}
```

The third review of the misuse benchmark (2026-12-15) found that a waiting
setup call's pending reads were listed syntactically and read a second time,
before the arguments, outside their control flow: `peek(false ? a() : "safe")`
called `a()`, and a throwing `a` failed the component. The arguments are now
evaluated once, as written, by the instance's memo, which tracks what they
read (peeks included) until it answers. A conditional's dead arm and a
short-circuited operand never run (`one`, `two`): were they evaluated, `boom`
would fail the page with "ran Ann".

Which setup calls wait is still decided statically, now through aliases of a
record and its field (`r = q; g = r.get`), a choice between closures (`pick`),
a closure handed to a local function that calls it (`run`), and an item of a
literal (`[f, h][0]`). Each would otherwise be made in the component's body,
where the pending read holds the component for good (the page stays on
`loading`). Every instance is made once: a later prop (`Bo`) or a later choice
(`live := false`) does not make it again.

## Frames

| instant | action | frame | effect / probe verdicts |
| ------- | ------ | ----- | ----------------------- |
| 0 | mount | `loading` | |
| 1 | resolve "profile:1" "Ann" | `safe/true/Ann/Ann/Ann/AnnAnn` | |
| 2 | handler `live := false` | `safe/true/Ann/Ann/Ann/AnnAnn` | |
| 3 | handler `id := 2` | `safe/true/Ann/Ann/Ann/AnnAnn` | |
| 4 | resolve "profile:2" "Bo" | `safe/true/Ann/Ann/Ann/AnnBo` | |

## Variant: the live arm runs once its value is there

```rx
import { createBox } from "./prims.js"
component Editor(props: { name: string }) {
  boom = () => fail("ran " + props.name)
  source live := true
  one = createBox(peek(live ? boom() : "safe"))
  <p>{one.value}</p>
}
component Page() {
  profile = await fetch("profile")
  <Editor name={profile} />
}
export default component App() {
  errored fallback(e) { <p>{e.message}</p> } {
    loading fallback { <p>loading</p> } { <Page /> }
  }
}
```

The same closure on the live arm is called, with the value that answered:
its failure is the component's.

| instant | action | frame | effect / probe verdicts |
| ------- | ------ | ----- | ----------------------- |
| 0 | mount | `loading` | |
| 1 | resolve "profile" "Ann" | `ran Ann` | |

## Variant: a closure that reads nothing pending, through the same shapes

```rx
import { createBox } from "./prims.js"
component Editor(props: { name: string }) {
  q = { get: () => "fixed" }
  r = q
  g = r.get
  one = createBox(peek(g()))
  <p>{one.value}{props.name}</p>
}
component Page() {
  profile = await fetch("profile")
  <Editor name={profile} />
}
export default component App() {
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading</p> } { <Page /> }
  }
}
```

| instant | action | frame | effect / probe verdicts |
| ------- | ------ | ----- | ----------------------- |
| 0 | mount | `loading` | |
| 1 | resolve "profile" "Ann" | `fixedAnn` | |
