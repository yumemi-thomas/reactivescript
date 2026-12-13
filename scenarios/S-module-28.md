# S-module-28 — a JS component's callback prop is what its declaration says, whatever its name

Rules: MO-10g, SC-4, W-2, 07 §4.

## Modules

```rx
-- module: ./kit.d.rx
// the same prop name, `onCompare`, in three declared forms
export component Marked(props: { onCompare: handler (v: number) => void })
export component Bare(props: { onCompare: (v: number) => void })
export component Plain(props: { onCompare: pure (v: number) => void })
// an `on…` prop the declaration does not type as a function
export component Loose(props: { onPick: any })
// `ref` as a component prop: the component calls it when it likes
export component RefMarked(props: { ref: handler (el: any) => void })
export component RefBare(props: { ref: (el: any) => void })
export component RefPlain(props: { ref: pure (el: any) => void })
export component RefLoose(props: { label: string })
```

On an element, an `on…` attribute and `ref` are handlers (SC-4, 07 §4).
On a declared JS component, a prop the declaration types as a function is
what the declaration says: `handler` makes a closure there a handler,
imperative scope where it may write, and so does a function type that
answers nothing with no word (2026-11-29: the library's to call, outside
the static graph, 08 CN-3b); `pure` makes it pure, as any closure made in
reactive scope is (MO-10g), however it is named. The name does not override
the declaration: a library may call `onCompare` while it computes, and its
declaration says so with `pure`. A prop the declaration does not type as a
function (`onPick: any`) keeps the name's reading. `ref` is a handler on
an element, where the DOM calls it once with the node; on a JavaScript component
it is a prop as any other, what its declaration says (a
component written in `.rx` is given it as an element is: SC-4b, S-view-10).

## Program

```rx
import { Marked, Bare, Plain, Loose, RefMarked, RefBare } from "./kit.js"
export default component App() {
  source n := 0
  source el := null
  <Marked onCompare={v => { n := v }} />
  <Bare onCompare={v => { n := v }} />
  <RefBare ref={e => { el := e }} />
  <Plain onCompare={v => n + v} />
  <Loose onPick={() => { n := n + 1 }} />
  <RefMarked ref={e => { el := e }} />
  <button onClick={() => { n := n + 1 }} ref={e => { el := e }}>{n}</button>
}
```

Accepted: the closures at `Marked`'s `handler` prop and at `Bare`'s
unmarked one write `n`; the closure at `Plain`'s is pure; the untyped `on…`
prop, the DOM event, the element's `ref`, `RefMarked`'s `ref` (declared
`handler`) and `RefBare`'s (a function type with no word) are handlers. The runners that execute have
no such components to run.

## Rejected variants

```rx
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
import { Plain } from "./kit.js"
export default component App() {
  source n := 0
  <Plain onCompare={v => { n := v }} />
  <p>{n}</p>
}
```

A function type marked `pure` is called while the library computes, so
the closure is pure, whatever the prop's name.

```rx
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
import { RefPlain } from "./kit.js"
export default component App() {
  source n := 0
  <RefPlain ref={e => { n := 1 }} />
  <p>{n}</p>
}
```

```rx
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
import { RefLoose } from "./kit.js"
export default component App() {
  source n := 0
  <RefLoose label="x" ref={e => { n := 1 }} />
  <p>{n}</p>
}
```

A `ref` the declaration does not name is pure too: nothing says when the
component calls it.
