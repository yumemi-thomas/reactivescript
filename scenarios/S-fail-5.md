# S-fail-5 — an `errored` fallback recovers: on its key, and by a retry of what it cannot name

Rules: H-12, D-41, AC-4, RG-2a, RG-2c, O-2. Found porting TanStack Router
(ports/tanstack-solid-router/README.md, R-a): upstream's `CatchBoundary`
gives its error component a `reset` and resets itself when its key
(`getResetKey`) changes. An RX `errored` fallback binds only the error. It
needs neither, as shown here.

- **On its key.** A failure is an answer of a reactive value (H-12). When the
  failed value's inputs change, it asks again, and an answer replaces the
  error: the fallback leaves (D-41) with nothing written to it. The content's
  healthy state is the same instance throughout: a key change that finds no
  error drops nothing.
- **A retry of what the fallback can name** is `refresh x` from its handler
  (AC-4, S-ai2-tracker instant 4).
- **A retry of what it cannot name** (a question asked inside a child
  component) remounts the content under a retry count: the boundary sits in
  a one-row `for` over `[tries]` (S-region-17), and the fallback's handler
  bumps `tries`. The row ends and a fresh one asks again, as upstream's
  reset re-keys its children. Only the retry remounts.

## Modules

```rx
-- module: ./user.rx
export component User(props: { id: number, attempt: number }) {
  source note := "-"
  user = await fetch(`u:${props.id}${props.attempt > 0 ? "#" + props.attempt : ""}`)
  <p>{props.id}:{user.name}:{note}</p>
}
```

## Program

```rx
import { User } from "./user.rx"
export default component App() {
  source id := 1
  source tries := 0
  <div>
    {for t in [tries] {
      errored fallback(e) { <p>failed {e.message}</p> } { <User id={id} attempt={t} /> }
    }}
  </div>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `` |
| 1 | resolve "u:1" {"name":"Ann"} | `1:Ann:-` |
| 2 | handler `note := "kept"` | `1:Ann:kept` |
| 3 | handler `id := 2` | `1:Ann:kept` |
| 4 | resolve "u:2" {"name":"Bo"} | `2:Bo:kept` |
| 5 | handler `id := 3` | `2:Bo:kept` |
| 6 | reject "u:3" "offline" | `failed offline` |
| 7 | handler `id := 4` | `failed offline` |
| 8 | resolve "u:4" {"name":"Dee"} | `4:Dee:kept` |
| 9 | handler `id := 5` | `4:Dee:kept` |
| 10 | reject "u:5" "offline" | `failed offline` |
| 11 | handler `tries := tries + 1` | `failed offline` |
| 12 | resolve "u:5#1" {"name":"Eve"} | `5:Eve:-` |

Instants 3–4: the id changes with no error showing: `User` is the same
instance and its `note` stays. Instants 7–8: the key changes behind the
fallback; the question for 4 is asked again with nothing written to the
boundary, and its answer recovers in one frame, the same `User` with its
`note`. Instants 10–12: the same id fails; the fallback cannot name
`User`'s `user`, so its retry bumps `tries`: the row ends with its failed
content and a fresh row asks for 5 again (a fresh `note`). The fallback
stays until that answer lands (instant 11): the new row's content is
pending behind no `loading`, so the change is held (H-4). The row hands
`User` its try only because the reference's network answers one flight per
key (`u:5#1` is the second request for 5); a real `fetch` asks again with
the same URL, and the oracle passes the same frames with `fetch("u:" +
props.id)` and `resolve user`.

## Variant: remount on its key only while the fallback shows

```rx
import { User } from "./user.rx"
component Failed(props: { id: number, message: string, retry: () => void }) {
  source at := peek(props.id)
  effect (props.id) { if ($0 != peek(at)) props.retry() }
  <p>failed {props.message}</p>
}
export default component App() {
  source id := 1
  source tries := 0
  <div>
    {for t in [tries] {
      errored fallback(e) { <Failed id={id} message={e.message} retry={() => { tries := tries + 1 }} /> } { <User id={id} attempt={t} /> }
    }}
  </div>
}
```

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `` |
| 1 | resolve "u:1" {"name":"Ann"} | `1:Ann:-` |
| 2 | handler `note := "kept"` | `1:Ann:kept` |
| 3 | handler `id := 2` | `1:Ann:kept` |
| 4 | resolve "u:2" {"name":"Bo"} | `2:Bo:kept` |
| 5 | handler `id := 3` | `2:Bo:kept` |
| 6 | reject "u:3" "offline" | `failed offline` |
| 7 | handler `id := 4` | `failed offline` |
| 8 | resolve "u:4#1" {"name":"Dee"} | `4:Dee:-` |

Upstream's `getResetKey`: the key resets the content only while the fallback
shows. The fallback exists only then (S-fail-6), so its effect sees the key
change only then: it remembers the key it was made under and retries when
the key moves (instant 7: a fresh row asks for 4). A healthy key change
keeps the content and its state (instants 3–4).

## Variant: a row per identity also resets healthy content

```rx
import { User } from "./user.rx"
export default component App() {
  source id := 1
  <div>
    {for k in [id] {
      errored fallback(e) { <p>failed {e.message}</p> } { <User id={k} attempt={0} /> }
    }}
  </div>
}
```

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `` |
| 1 | resolve "u:1" {"name":"Ann"} | `1:Ann:-` |
| 2 | handler `note := "kept"` | `1:Ann:kept` |
| 3 | handler `id := 2` | `1:Ann:kept` |
| 4 | resolve "u:2" {"name":"Bo"} | `2:Bo:-` |
| 5 | handler `id := 3` | `2:Bo:-` |
| 6 | reject "u:3" "offline" | `failed offline` |
| 7 | handler `id := 4` | `failed offline` |
| 8 | resolve "u:4" {"name":"Dee"} | `4:Dee:-` |

The idiom of S-region-17 recovers too (instants 7–8), but it ends the row on
every key change, a healthy one included (instant 4: `note` is dropped).
Upstream's `CatchBoundary` remounts only when its key changes while its
fallback shows. Use the row per identity when each identity should start
fresh; for recovery alone, the boundary above needs no key.
