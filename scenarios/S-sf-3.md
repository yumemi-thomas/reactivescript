# S-sf-3 — A server function and other modules: a function, an error class and a server function of theirs

Rules exercised: SF-3, SF-3a, SF-3b, SF-5, SF-7a; MO-1, MO-3, MO-6.

## Modules

```rx
-- module: ./api.d.rx
export server pure fn findUser(id: number): Promise<{ id: number; name: string } | null>
```

```rx
-- module: ./names.rx
export error NoUser(id: number) => `no user ${id}`
OPEN = "["
fn wrap(s: string) => OPEN + s + "]"
export LAST = 2
export fn label(s: string) => wrap(s.toUpperCase())
export source shown := 1
export fn isShown(id: number) => id == shown
```

```rx
-- module: ./users.rx
import { findUser } from "./api"
import { NoUser } from "./names.rx"
export { NoUser, label as tag } from "./names.rx"
export server fn one(id: number) {
  let u = await findUser(id)
  if (u == null) { throw NoUser(id) }
  return u
}
```

## Program

```rx
import { NoUser, one, tag } from "./users.rx"
import { LAST, isShown, shown } from "./names.rx"
server fn title(id: number) {
  let u = await one(id)
  if (u.id > LAST) { throw NoUser(u.id) }
  return tag(u.name)
}
export default component App() {
  source id := 1
  name = await title(id)

  errored fallback(e) { <p>failed</p> } {
    errored fallback(e: NoUser) { <p>nobody: {e.message}</p> } {
      loading fallback { <p>…</p> } { <p>{name}{isShown(id) ? "!" : ""}</p> }
    }
  }
}
```

What a server function names of another module is what it may name of its
own (SF-3a): the module gives it apart from its state, so the source
`shown` is made for the page and for no request. `one`, called in
`title`'s body, runs in the same request; the class it throws is the one
the page's boundary tests, by whichever module it was reached.

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `…` |
| 1 | resolve "findUser:1" { id: 1, name: "Ann" } | `[ANN]!` |
| 2 | handler `id := 2` | `[ANN]!` |
| 3 | resolve "findUser:2" { id: 2, name: "Bo" } | `[BO]` |
| 4 | handler `id := 3` | `[BO]` |
| 5 | resolve "findUser:3" { id: 3, name: "Cy" } | `nobody: no user 3` |

## Rejected variants

A function of another module that reads what is the page's, through
whatever it calls, is refused where the server function names it:

```rx
-- reject: SERVER_CAPTURE
import { isShown } from "./names.rx"
server fn here(id: number) { return isShown(id) }
export default component App() { <p>x</p> }
```

A constant is made of literals and other constants (SF-3b). What a source
is in is none, whatever its name is in another file:

```rx
-- reject: SERVER_CAPTURE
source n := 1
NEXT = n + 1
server fn here() { return NEXT }
export default component App() { <p>x</p> }
```

`.rx` runs on both sides, so `server` on its import would promise what is
not so (SF-5):

```rx
-- reject: IMPORT_ROW_MISMATCH
import server { tag } from "./users.rx"
server fn here(s: string) { return tag(s) }
export default component App() { <p>x</p> }
```
