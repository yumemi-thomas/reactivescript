# S-seed-peek-setup-3 — a setup call given what a closure reads when it is called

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
  a = () => props.name
  b = a
  c = () => b()
  o = { get: () => props.name }
  one = createBox(peek(a()))
  two = createBox(peek(c()))
  three = createBox(peek(o.get()))
  four = createBox(peek((() => props.name)()))
  <p>{one.value}{two.value}{three.value}{four.value}</p>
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

The misuse benchmark's second review (2026-12-14) found a way around
S-seed-peek-setup-2: an alias that is a closure, called in the argument
(`a = () => props.name; createBox(peek(a()))`). The closure itself is not
pending — calling it is: it reads the prop, which the parent's `await` may
still be loading. The block's callables whose call reads a pending value are
now found with the pending names, to the same fixpoint: an equation bound to
an expression closure (its parameters shadow what they name), an alias of
one (`b = a`), a closure that calls one (`c = () => b()`), a record
literal's field (`o.get`), and a closure called where it stands. A setup
call given such a call waits for it (`__rt.instance`), the call being its
tracked read. A closure passed uncalled reads nothing (the variant below):
the setup call is made at once.

## Frames

| instant | action | frame | effect / probe verdicts |
| ------- | ------ | ----- | ----------------------- |
| 0 | mount | `loading` | |
| 1 | resolve "profile:1" "Ann" | `AnnAnnAnnAnnAnn` | |
| 2 | handler `id := 2` | `AnnAnnAnnAnnAnn` | |
| 3 | resolve "profile:2" "Bo" | `AnnAnnAnnAnnBo` | |

## Variant: the awaited value fails

```rx
import { createBox } from "./prims.js"
component Editor(props: { name: string }) {
  a = () => props.name
  one = createBox(peek(a()))
  <p>{one.value}</p>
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
| 1 | reject "profile" "down" | `failed` | |

## Variant: the component goes before the value answers

```rx
import { createBox } from "./prims.js"
component Editor(props: { name: string }) {
  a = () => props.name
  one = createBox(peek(a()))
  <p>{one.value}</p>
}
component Page() {
  profile = await fetch("profile")
  <Editor name={profile} />
}
export default component App() {
  source open := true
  <div>{if open {
    errored fallback(e) { <p>failed</p> } {
      loading fallback { <p>loading</p> } { <Page /> }
    }
  } else { <p>gone</p> }}</div>
}
```

| instant | action | frame | effect / probe verdicts |
| ------- | ------ | ----- | ----------------------- |
| 0 | mount | `loading` | |
| 1 | handler `open := false` | `gone` | |
| 2 | resolve "profile" "Ann" | `gone` | |

## Variant: closures that read nothing pending when called

```rx
import { createBox } from "./prims.js"
component Editor(props: { name: string }) {
  a = (props) => props.name
  kept = createBox(peek(a({ name: "Bo" })))
  <p>{kept.value}{props.name}</p>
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

The closure's parameter shadows the component's props: calling it reads
what it is given, so the setup call is made at once.

| instant | action | frame | effect / probe verdicts |
| ------- | ------ | ----- | ----------------------- |
| 0 | mount | `loading` | |
| 1 | resolve "profile" "Ann" | `BoAnn` | |
