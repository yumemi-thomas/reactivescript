# S-sf-4 — a server fn whose body only reads is a loader: `reads`, never `pure`

Rules exercised: SF-1b, R-io-5, R-io-6. A server fn is io only where its body calls io (SF-1b), and a call that only
reads is not io where it is asked once (R-io-5). Until re-check 14 (F6) a body that called a `reads` row made the
server fn io, so the guide's own `list = await listEntries()` was refused with no fix printed, and the only spelling
both checkers took was a false `server pure fn` over a table rows are pushed to. The server fn is now a loader that
only reads: accepted awaited, refused where its answer is kept (with what its body calls named, and no `pure`); one
whose body calls io is refused as before, printing the word that would say the call only reads, where its row is.

## Modules

```rx
-- module: ./db.d.rx
export reads fn entries(): string[]
export fn store(text: string): void
export fn touch(): string[]
```

## Program

```rx
import { entries, store } from "./db"
server fn listEntries() {
  return entries()
}
server fn addEntry(text: string) {
  store(text)
  return text
}
export default component App() {
  list = await listEntries()
  action add(t: string) {
    try {
      await addEntry(t)
      refresh list
    } catch (e) { }
  }
  errored fallback(e) { <p>{e.message}</p> } {
    loading fallback { <p>…</p> } { <button onClick={() => { add("x") }}>{list.join(",")}</button> }
  }
}
```

## Rejected variants

Its answer kept where nothing asks it again (a promise in an equation, not awaited):

```rx
-- reject: IO_IN_REACTIVE
import { entries } from "./db"
server fn listEntries() {
  return entries()
}
export default component App() {
  n = listEntries()
  <p>{String(n)}</p>
}
```

A body that calls io (`touch` writes) makes the server fn io:

```rx
-- reject: IO_IN_REACTIVE
import { touch } from "./db"
server fn listEntries() {
  return touch()
}
export default component App() {
  list = await listEntries()
  errored fallback(e) { <p>{e.message}</p> } {
    loading fallback { <p>…</p> } { <p>{list.join(",")}</p> }
  }
}
```
