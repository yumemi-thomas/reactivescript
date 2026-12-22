# S-module-28 — a JS component's callback prop is what its declaration says, whatever its name

Rules: MO-10g, MO-10j, SC-4, W-2, 07 §4.

## Modules

```rx
-- module: ./kit.d.rx
// the same prop name, `onCompare`, in three declared forms
export fn listen(f: handler () => void): void
export fn consume(f: handler () => Promise<void>): void
export component Waits(props: { onCompare: handler (v: number) => Promise<void> })
export component Marked(props: { onCompare: handler (v: number) => void })
export component Plain(props: { onCompare: (v: number) => void })
export component Tracked(props: { onCompare: tracked (v: number) => void })
// an `on…` prop the declaration does not type as a function
export component Loose(props: { onPick: any })
// `ref` as a component prop: the component calls it when it likes
export component RefTracked(props: { ref: tracked (el: any) => void })
export component RefMarked(props: { ref: handler (el: any) => void })
export component RefPlain(props: { ref: (el: any) => void })
export component RefLoose(props: { label: string })
```

On an element, an `on…` attribute and `ref` are handlers (SC-4, 07 §4).
On a declared JS component, a prop the declaration types as a function is
what the declaration says: `handler` makes a closure there a handler,
imperative scope where it may write; a function type without it, plain or
`tracked`, is pure, as any closure made in reactive scope is (MO-10g,
MO-10j). The name does not override the declaration: a library may call
`onCompare` while it computes. A prop the declaration does not type as a
function (`onPick: any`) keeps the name's reading. `ref` is a handler on
an element, where the DOM calls it once with the node. On a JS component
it is a handler only when the declaration says so. S-module-39 covers native
wrappers.

## Program

```rx
import { Marked, Plain, Tracked, Loose, RefMarked } from "./kit.js"
export default component App() {
  source n := 0
  source el := null
  <Marked onCompare={v => { n := v }} />
  <Plain onCompare={v => n + v} />
  <Tracked onCompare={v => n * v} />
  <Loose onPick={() => { n := n + 1 }} />
  <RefMarked ref={e => { el := e }} />
  <button onClick={() => { n := n + 1 }} ref={e => { el := e }}>{n}</button>
}
```

Accepted: the closure at `Marked`'s `handler` prop writes `n`; the closures
at `Plain`'s and `Tracked`'s are pure; the untyped `on…` prop, the DOM
event, the element's `ref` and `RefMarked`'s `ref` (declared `handler`) are handlers. The runners that execute have
no such components to run.

## Rejected variants

```rx
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
import { Tracked } from "./kit.js"
export default component App() {
  source n := 0
  <Tracked onCompare={v => { n := v }} />
  <p>{n}</p>
}
```

`tracked`: the library calls it inside a computation of its own; a write
there is refused, although the prop is named `on…`.

```rx
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
import { Plain } from "./kit.js"
export default component App() {
  source n := 0
  <Plain onCompare={v => { n := v }} />
  <p>{n}</p>
}
```

A function type without `handler` says nothing of when it is called, so
the closure is pure, whatever the prop's name.

```rx
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
import { RefTracked } from "./kit.js"
export default component App() {
  source n := 0
  <RefTracked ref={e => { n := 1 }} />
  <p>{n}</p>
}
```

`ref` on a component is what its declaration says: here `tracked`, called
inside the library's computation, so the write is refused as it is for
`onCompare`. A JS component must explicitly opt into handler refs.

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

**Rejecting handlers**

A callback declared to return `void` can discard a rejected promise.
The obligation follows a wrapper even when it forwards the callback by name.

```rx
-- reject: REJECTION_DROPPED
import { Marked } from "./kit.js"
action save(v: number) rejects(Error) { let r = await fetch("save") }
export default component App() {
  <Marked onCompare={save} />
}
```

```rx
-- reject: REJECTION_DROPPED
import { Marked } from "./kit.js"
component Wrap(props: { onCompare: (v: number) => void }) {
  <Marked onCompare={props.onCompare} />
}
action save(v: number) rejects(Error) { let r = await fetch("save") }
export default component App() {
  <Wrap onCompare={save} />
}
```

```rx
-- accept
import { Marked, Waits } from "./kit.js"
action save(v: number) rejects(Error) { let r = await fetch("save") }
action handled(v: number) { try { await save(v) } catch (e) {} }
export default component App() {
  <Marked onCompare={handled} />
  <Waits onCompare={save} />
}
```

```rx
-- reject: REJECTION_DROPPED
import { listen } from "./kit.js"
action save() rejects(Error) { let r = await fetch("save") }
export default component App() {
  <button onClick={() => listen(save)}>register</button>
}
```

```rx
-- accept
import { consume } from "./kit.js"
action save() rejects(Error) { let r = await fetch("save") }
export default component App() {
  <button onClick={() => consume(save)}>register</button>
}
```
