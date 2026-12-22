# S-seed-peek-setup — a setup call whose argument peeks a value still loading waits for it

Rules exercised: E-4, MO-10, CN-3.

## Modules

```rx
-- module: ./prims.d.rx
export pure fn createBox(initial: string): { value: string } instantiates
```

## Program

```rx
import { createBox } from "./prims.js"
component Editor(props: { name: string }) {
  box = createBox(peek(props.name))
  <p>{box.value}</p>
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

A setup call (`instantiates`, MO-10) reads its value arguments once, as a
seed does (E-4, S-seed-peek), and the one it peeks may still be loading in
an ancestor's `await` with the only `loading` region above the ancestor.
This is the package misuse benchmark's f22: Formisch's
`createForm({ initialInput: peek(props.profile) })` under the page's await
stayed on `loading`, because the arguments were read inside the component's
own setup. A setup call whose value argument peeks now reads its arguments
in a computation of their own, and the instance is made from their answer,
under an owner of its own, as soon as they have answered (`__rt.instance`:
a render effect of its own makes it, so a setup call made only for its
effects still runs as the component is set up when nothing is pending),
and the component's view waits for it in a computation of its own
(`__rt.after`), since a component in the view may read the instance as it
is set up (Formisch's `<Form of={form}>`). The
compiler does this for any value argument that reads, outside a closure,
something that may be pending as the component is set up: a prop, an
`await`, or a name of the block that reads one (an alias, another setup
call's instance; revised 2026-12-14 after review, S-seed-peek-setup-2). A
result with `ref` parts (a tuple or record of accessors) waits as well, its
parts read through the instance, and so does an RX `fn` that instantiates.
A setup call that reads nothing pending is made in place as before.

Once it is made, the instance keeps the first value: a later answer of the
parent's question does not reach it (instant 3).

## Frames

| instant | action | frame | effect / probe verdicts |
| ------- | ------ | ----- | ----------------------- |
| 0 | mount | `loading` | |
| 1 | resolve "profile:1" "Ann" | `AnnAnn` | |
| 2 | handler `id := 2` | `AnnAnn` | |
| 3 | resolve "profile:2" "Bo" | `AnnBo` | |
