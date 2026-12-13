# S-sf-3 — A wrapped server function exported from its module

Rules exercised: SF-1d, SF-2b, MO-3.

## Modules

```rx
-- module: ./api.d.rx
export server pure fn findUser(id: number): Promise<{ id: number; name: string; secret: string }>
```

```rx
-- module: ./users.rx
import pure { GET } from "@solidjs/web/server-functions"
import { findUser } from "./api"
export getUser = GET(server fn (id: number) {
  let u = await findUser(id)
  return { name: u.name }
})
```

## Program

```rx
import { getUser } from "./users.rx"
export default component App() {
  source id := 1
  user = await getUser(id)

  errored fallback(e) { <p>error: {e.message}</p> } {
    loading fallback { <p>…</p> } { <p>{user.name}</p> }
  }
}
```

A module's data layer, as an app keeps it: each server fn wrapped where it is
declared (the router's `query`, Solid's `GET`) and exported. The equation is
the server fn the wrapper returns (SF-1d), in the module that imports it as
in its own: `getUser(id)` calls it with `id`. (Until 2026-11-29 an importer
bound it as an equation's value, an accessor, and called it with nothing
before calling what that answered: the router's cache asked the server with
no arguments.)

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `…` |
| 1 | resolve "findUser:1" { id: 1, name: "Ann", secret: "s" } | `Ann` |
| 2 | handler `id := 2` | `Ann` |
| 3 | resolve "findUser:2" { id: 2, name: "Bo", secret: "t" } | `Bo` |
