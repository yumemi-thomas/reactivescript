# S-seed-peek-setup-2 — what reaches a setup call from a value still loading, through aliases and other setup calls

Rules exercised: E-4, MO-10, CN-3.

## Modules

```rx
-- module: ./prims.d.rx
export pure fn createBox<T>(initial: T): { value: T } instantiates
```

## Program

```rx
import { createBox } from "./prims.js"
fn counter(start: string) {
  source n := start
  { get: () => n }
}
component Editor(props: { name: string }) {
  a = props.name
  inner = createBox(peek(a))
  outer = createBox(inner)
  c = counter(peek(a))
  <p>{outer.value.value}{c.get()}</p>
}
component Page() {
  source id := 1
  profile = await fetch("profile:" + id)
  <Editor name={profile} /><i>{profile}</i>
}
export default component App() {
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading</p> } { <Page /> }
  }
}
```

The misuse benchmark's review (2026-12-14) found two ways around
S-seed-peek-setup: a setup call given a peek of an alias of the prop
(`a = props.name; createBox(peek(a))`), and one given the instance of
another (`createBox(inner)`, `inner` made from the peek). Both read, as the
component is set up, a value still loading in the parent's `await`, and
Solid refused the read (PENDING_ASYNC_UNTRACKED_READ). A value that may be
pending as a component is set up is now followed through the block: a
prop, an `await`, and whatever reads one of them outside a closure (an
equation, a source's seed, a setup call's instance), to a fixpoint. A
setup call given one — a declared JS primitive, whatever its result's
shape (one with `ref` parts reads them through the instance), or an RX
`fn` that instantiates (`counter`) — is made once it has answered
(`__rt.instance`), and the view that reads it waits for it.

## Frames

| instant | action | frame | effect / probe verdicts |
| ------- | ------ | ----- | ----------------------- |
| 0 | mount | `loading` | |
| 1 | resolve "profile:1" "Ann" | `AnnAnnAnn` | |
| 2 | handler `id := 2` | `AnnAnnAnn` | |
| 3 | resolve "profile:2" "Bo" | `AnnAnnBo` | |
