# @reactivescript/edits

Several edits to one server answer, out at the same time. Each shows at once, each is refused on its own, and none
waits for another. Not published; build it with `rxc build --lib packages/edits`.

For one write at a time, or writes to different slots, use `guess` (guide/async.md, section 3). Use this when a user
can start a second edit on the same list before the first is answered.

```rx
import { createEdits } from "@reactivescript/edits"
import { changed } from "./issues"
import { fetchIssues, sendChange } from "./api.js"

edits = createEdits({ key: filter, read: fetchIssues, save: sendChange, apply: changed })
issues key id = edits.value                                   // the list, with the edits on it
failed key id = edits.failed                                  // one entry for each refusal
<button onClick={() => { edits.run({ kind: "remove", id }) }}>delete</button>
```

[examples/edits](../../examples/edits) is a whole app on it.

**Key the list by the row's id**: `issues key id = edits.value`. Each answer is new data, so without `key id` every row
is made again when any edit starts, lands or is refused, and an input in a row loses its focus and what was typed into
it. With it, a row lives as long as its id is in the list. Key a page or an editor by the id too: `<Editor
key={issue.id} issue={issue} />`.

## What you give it

| option | |
| --- | --- |
| `key` | What is asked: a filter, an id, or a plain record of them (`{ open, page }`). A new key asks again; a record that holds the same values does not. |
| `read(key)` | Asks the server. It must read nothing that changes besides `key`. |
| `save(op)` | Sends one edit. It rejects when the server refuses it. To choose between two writes, pass a function that does: `fn send(op: Change) => op.join ? joinShift(op.id) : leaveShift(op.id)`, then `save: send`. |
| `apply(value, op, key)` | One edit done to an answer. It returns a new value and does not change the one it is given. |

`op` is your own data, of any shape. Keep what a retry or a message needs in it.

**`apply` must be safe to run twice and on any answer.** An edit stays on top of the list until an answer asked after
the server accepted it, and that list may hold it already. So say where things end up (`title` is now this, `open` is
now false), not how far they move (`count + 1`). Add a row only if its id is absent. Find rows by id, and use `key` to
decide whether a new row belongs in this list.

## What it answers

| field | |
| --- | --- |
| `value` | The newest answer with the edits on it. It loads and fails as the question does, so read it under `loading` and `errored`. |
| `run(op)` | Starts an edit. Its promise never rejects: `true` if the server accepted it, `false` if not. `true` comes when the list has been asked again too, so it waits as long as that question does. To close a form, do not wait for it: `running` and `failed` say how the edit goes. |
| `running` | `{ id, op }` of each edit the server has not answered. |
| `failed` | `{ id, op, error }` of each refused one, until `dismiss(id)`. |
| `dismiss(id)` | Forgets a failure. |
| `reload()` | Asks again, also while the list is still loading. The first of those answers is shown, and an older one that comes after a newer one changes nothing, so a question the server never answers holds nothing up. |
| `refreshError` | Why the last `reload` failed, or `""`. A later answer clears it. |

To try a failed edit again: `edits.dismiss(f.id) edits.run(f.op)`.

## What happens to an edit

1. `run` puts it on the list and calls `save`.
2. **Refused**: it goes to `failed`, and leaves the list. The other edits stay. The list is not asked again: a refusal
   can mean it is out of date (someone else took the last place), so where that matters, ask again:
   `action change(op: Change) { try { let ok = await edits.run(op); if (!ok) { edits.reload() } } catch (e) { } }`.
3. **Accepted**: it stays on the list, and the question is asked again. It leaves when an answer *asked after it was
   accepted* arrives. An older answer that arrives late does not drop it.
4. **Accepted, but the list could not be asked again**: this is `refreshError`, never a failed edit. The edit stays on
   the list.

Answers are ordered by when they were asked, one count for each `createEdits`. Nothing is shared between instances or
between requests on a server.

## Where to create it

In the component that should still show a failure when the edit comes back. An editor that closes when the user moves on
should be given `edits.run`, not its own `createEdits`. When its owner goes away, edits already sent still reach the
server, and their results are dropped.

## What it relies on, and its limits

- **The server reads its own writes.** Once it has accepted an edit, the next `read` must hold it. With a cache or a
  replica that lags, the row goes back to its old value until a later answer.
- **`key` and `op` are plain data.** Keys are compared as JSON.
- **The last word is the server's.** Two edits to one field show in the order they were started. If the server took
  them in the other order, the next answer shows that.
- **No timeouts and no automatic retries.** An edit that is never answered stays in `running` and holds nothing up. If
  you add a timeout to `save`, a late edit may still have been taken by the server: say "not confirmed", and make a
  retry safe by sending an id the server knows (`newId()` in the example).
- **While a new key loads, edits wait with it.** The old list stays on screen until the new one arrives (spec/02 H-2),
  and an edit started, accepted or refused in between shows in that frame. Failures do not wait: they show at once.
- **Cost.** The answer is copied on each change, because Solid's keyed stores bring back a removed row's old fields when
  the same object returns. Every edit also runs `apply`. Both are small next to rendering the list. In development, Solid
  may print `IMMUTABLE_UPDATE_IN_STORE` about the package's own list of edits: a hint about cost, not a fault.
- **A list the server failed to render** is asked for twice when it is first tried again.

Compiled code checks the runtime's version when it loads (spec/11 CP-4f). After you rebuild the compiler or the runtime,
rebuild `dist`: `rxc build --lib packages/edits`.

Tests: `node compiler/test/edits.mjs` (the app, served and hydrated too), `node compiler/test/edits-vite.mjs` (the
example as it is, under Vite, with this `dist`) and `node compiler/test/edits-schedules.mjs` (random schedules;
`--record` for a record key).
