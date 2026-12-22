# S-module-73 — JS rows the package misuse benchmark found open

Rules: R-f-6, EF-5b, W-1a, E-5a, MO-3, MO-8l, MO-11s.

What a JS declaration says is checked at the call as an RX body's would be
(2026-12-14, `bench/misuse`): a declared `rejects(…)` is a failure a caller
must await or hand on, a JS module constant is a value no reader may change
in place, and a fn or disposer named as a statement does nothing. A refusal
that rests only on a generated draft's undecided word names the draft and
the question to decide (MO-8l); it is advice only where the project chose
that (S-module-74).

## Modules

```rx
-- module: ./api.d.rx
export error Refused
export fn save(name: string): Promise<void> rejects(Refused)
export fn listen(f: () => void): () => void
export const roles
export const names: string[]
export pure fn usePeople(): ref { name: string }[]
```

```rx
-- module: ./node_modules/.rx-types/@demo/shell.d.rx
//@ generated from @demo/shell's types (MO-8l)
export fn label(text: string): string
export fn onTick(cb: () => void): () => void
export fn mountPanel(view: any): any
```

```rx
-- module: ./base.d.rx
export const Base
export pure fn makeClient(cls: any): { name: string } instantiates
```

```rx
-- module: ./lib.rx
import { Base } from "./base.js"
export Client = Base
source n := 0
export action bump() { n := n + 1 }
export Counted = n + 1
```

```rx
-- module: ./rx-types/@demo/kept.d.rx
export fn label(text: string): string
```

```rx
-- module: ./draft.d.rx
//@ generated ./draft.js (rx-declare)
export error Refused
export fn label(text: string): string
export fn save(name: string): Promise<void> rejects(Refused)
export fn reviewed(text: string): string trusted
```

## Program

```rx
import { save, listen } from "./api.js"
export default component App() {
  source note := ""
  source n := 0
  action submit() {
    try {
      await save("a")
      note := "saved"
    } catch (e) {
      note := e.message
    }
  }
  effect (n) {
    let stop = listen(() => {})
    return () => { stop() }
  }
  <button onClick={() => { submit() }}>save</button>
  <p>{note}</p>
}
```

## Rejected variants

```rx
-- reject: REJECTION_DROPPED
import { save } from "./api.js"
export default component App() {
  source note := ""
  action submit() {
    try {
      save("a")
      note := "saved"
    } catch (e) {
      note := e.message
    }
  }
  <button onClick={() => { submit() }}>save</button>
  <p>{note}</p>
}
```

A JS fn that declares `rejects(…)` answers a promise that can reject: called
without `await`, the action's `catch` never sees the refusal and "saved" is
shown (R-f-6). The same holds for a promise kept in a local and never
awaited, and for a handler that calls it directly.

```rx
-- reject: REJECTION_DROPPED
import { save } from "./api.js"
export default component App() {
  source note := ""
  action submit() {
    try {
      let p = save("a")
      note := "saved"
    } catch (e) {
      note := e.message
    }
  }
  <button onClick={() => { submit() }}>save</button>
  <p>{note}</p>
}
```

```rx
-- reject: NAMED_NOT_CALLED
import { listen } from "./api.js"
export default component App() {
  source hits := 0
  effect (hits) {
    let stop = listen(() => {})
    return () => { stop }
  }
  <p>{hits}</p>
}
```

The cleanup names the disposer and never calls it: the listener outlives
the component (EF-5b).

```rx
-- reject: NAMED_NOT_CALLED
component Badge(props: { onCycle: () => void }) {
  <button onClick={() => { props.onCycle }}>cycle</button>
}
export default component App() {
  source n := 0
  <Badge onCycle={() => { n := n + 1 }} />
  <p>{n}</p>
}
```

```rx
-- reject: MUTATION_IN_PLACE
import { roles } from "./api.js"
export default component App() {
  <p>{roles.reverse().join(", ")}</p>
}
```

A JS module constant is shared by every reader of the module: reversing it
in place while the view computes changes what each of them holds, and
re-running the view reverses it again (W-1a). Declared with a type or
without one, it is the same value.

```rx
-- reject: MUTATION_IN_PLACE
import { names } from "./api.js"
export default component App() {
  <p>{names.reverse().join(", ")}</p>
}
```

```rx
-- accept
-- advice: none
import { names } from "./api.js"
export default component App() {
  <p>{names.toReversed().join(", ")}</p>
}
```

```rx
-- reject: MUTATION_IN_PLACE
import { usePeople } from "./api.js"
export default component App() {
  people = usePeople()
  <ul>{for p in people.sort((a, b) => a.name < b.name ? 1 : -1) { <li>{p.name}</li> }}</ul>
}
```

What a JS function's reader answers (a `ref` result: a router's loader
data, a query's cached rows) is the library's value, which its other
readers share: sorting it in place reorders it for all of them, and tells
none (the benchmark's r36). `people.toSorted(…)` is the copy.

```rx
-- accept
-- advice: none
import { usePeople } from "./api.js"
export default component App() {
  people = usePeople()
  <ul>{for p in people.toSorted((a, b) => a.name < b.name ? 1 : -1) { <li>{p.name}</li> }}</ul>
}
```

```rx
-- reject: IO_IN_REACTIVE
import { label } from "@demo/shell"
export default component App() {
  source name := "Ann"
  shown = label(name)
  <p>{shown}</p>
}
```

The generated draft leaves `label` io (no `pure`): calling it while the
view computes is refused (IO-2) by a word nobody has decided, and the
message says so and where to decide it (MO-8l). The same program under a
project that chose `drafts: "advice"` is S-module-74's.

```rx
-- reject: IO_IN_REACTIVE
import { label } from "@demo/kept"
export default component App() {
  source name := "Ann"
  shown = label(name)
  <p>{shown}</p>
}
```

The same row in a declaration a person wrote is a decision: refused.

```rx
-- reject: IO_IN_REACTIVE
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
import { onTick } from "@demo/shell"
export default component App() {
  source n := 0
  action tick() { n := n + 1 }
  stop = onTick(() => { tick() })
  <p>{n}</p>
}
```

Whether `onTick` writes anything (`pure`), and whether it calls its
callback later (`handler`) or while it computes, is what the draft does not
say: two refusals, each naming the draft.

```rx
-- reject: IO_IN_REACTIVE
-- reject: CONTEXT_NOT_FOUND
import { mountPanel } from "@demo/shell"
context tone: string
component Panel(props) { <p>{use tone}</p> }
export default component App() {
  provide tone = "dark"
  panel = mountPanel(Panel)
  <p>app</p>
}
```

Where `mountPanel` renders the component it is given (MO-11s) is undecided:
under a root of its own `use tone` would find no provision, refused until
the draft says `renders(…)` (besides the io refusal for the call itself).

```rx
-- accept
-- advice: none
import { Client } from "./lib.rx"
import { makeClient } from "./base.js"
export default component App() {
  cls = peek(Client)
  client = makeClient(cls)
  <p>{client.name}</p>
}
```

`Client` is an equation of a JS module's constant: it reads nothing that
changes, and its module's signature says so (`export Client: fixed …`,
MO-3), so a kept `peek` of it keeps nothing an importer could miss (E-5a).
The inline form, `makeClient(peek(Client))`, was accepted before; naming
the snapshot no longer changes the verdict (the benchmark's tc08).

```rx
-- reject: SNAPSHOT_KEPT
import { Counted } from "./lib.rx"
import { makeClient } from "./base.js"
export default component App() {
  cls = peek(Counted)
  client = makeClient(cls)
  <p>{client.name}</p>
}
```

`Counted` reads a source its module's `bump` writes: it changes, and a
kept `peek` keeps its first value.

An explicit assertion supplies one binding's missing purity decision.
Aliases of the same export still default to IO. The failure row still
applies and a reviewed or authored IO declaration wins.

```rx
-- accept
import pure { label as show } from "@demo/shell"
import pure { label } from "./draft.js"
export default component App() { <p>{show(label("x"))}</p> }
```

```rx
-- reject: IO_IN_REACTIVE
import pure { label as show } from "@demo/shell"
import { label } from "@demo/shell"
export default component App() { <p>{show(label("x"))}</p> }
```

```rx
-- reject: REJECTION_DROPPED
import pure { save } from "./draft.js"
export default component App() {
  <button onClick={() => { save("x") }}>Save</button>
}
```

```rx
-- reject: IMPORT_ROW_MISMATCH
import pure { reviewed } from "./draft.js"
export default component App() { <p>{reviewed("x")}</p> }
```

```rx
-- reject: IMPORT_ROW_MISMATCH
import pure { label } from "@demo/kept"
export default component App() { <p>{label("x")}</p> }
```
