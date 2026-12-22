# Async in .rx

Look things up here. [Write an app](app.md) shows the usual read, save and guess first. The numbers in parentheses are
rules in `spec/`.

## Clearing a draft after a successful submit

Suppose a user ships K/4 from A and stages W/1 in B before the receipt arrives. Success should clear A
and leave W/1 for the next shipment. If the user stages K/4 again in A, even with identical text, that
also counts as new cargo. Only the application knows which edits count.

Give each slot a revision. Advance it on every stage and drop, including a drop followed by a re-add.
Capture the payload and revision together. On success use an updater to compare against the slot being
written. Define `edit` outside the component and the source and actions inside it.

```rx
type Slot = { text: string; revision: number }
fn edit(slot: Slot, text: string): Slot => ({ text, revision: slot.revision + 1 })

source a: Slot := { text: "-", revision: 0 }
source status := "idle"
action stage(text: string) { a := x => edit(x, text) }
action submit() {
  affects status
  let sent = a
  try {
    await ship(sent.text)
    a := current => current.revision === sent.revision ? edit(current, "-") : current
    status := "sent"
  } catch {
    status := "failed"
  }
}
```

Disable Submit while `pending? status` or the slot is empty. Keep editing enabled. Check each of several slots in the
same action. See the [two-slot example](../scenarios/S-action-reconcile.md).

A record held across an `await` is a copy, so `a === sent` misses even without an edit
([KEPT_IDENTITY](diagnostics.md#kept_identity)). A stable id identifies the slot, and a revision identifies the edit.
For retries after an uncertain network outcome, the service also needs a way to recognize a repeated submission.

## Closing a view while a save is pending

A save that has started runs to its end when Escape closes its editor, a guess removes its row or the page changes:
its success, `catch` and `finally` steps still run, and its callbacks can update a parent. What it wrote for the closed
view stays invisible.

Take the id and the payload before suspending. The live prop can be another entity after the wait, so reading it is
refused (`PROP_AFTER_AWAIT`). A callback such as `props.saved(id)` can still be called. Inside `{if note { … }}`, a
closure that runs after the region has closed sees `note` as it last was there. Here the editor shows its own progress with
`pending? stored`. The parent still gets the outcome if the editor closes.

```rx
source stored := ""
saving = pending? stored
action save() {
  affects stored
  let id = props.note.id
  let body = draft
  try {
    await send(id, body)
    stored := body
    props.saved(id)
  } catch (e) {
    props.failed(id, e.message)
  }
}
```

If the parent must show progress after the editor closes, let the parent own the save and its pending state.
If the host never settles, the action stays open. Arrange a timeout with the host when that matters.

An action an effect starts, for an autosave say, does not hold a click made later. An event's `preventDefault()` comes before
the first `await` (`EXPIRED_EVENT_FIELD`).

## When does a request start?

A bound equation runs on mount even if its answer is hidden. Put the `await` in the branch that needs it, as in
`rows = selected == null ? [] : await fetchRows(selected)`. Delete unused equations, and keep independent fields in
separate equations or contexts: a record that reads a menu flag and a held page number makes the menu wait too.

## What lands together, and what waits

Everything one run writes (one handler call, one apply block) lands together, as one **instant** (W-3). An instant
waits, or is **held**, while anything downstream of it is still loading (H-2), with or without an `await`:
`open := false; page := 2` closes the menu only when page 2 arrives, if a fetch reads `page`. An action keeps its change
open across its awaits, and the handler that launches it joins it (AC-1).

Each `onFlush` callback is an instant of its own, in the order registered (S-flush-order). An equation or a provision
that combines two values joins their holds.

Usually that's right: the screen changes in one frame. When a write must not wait (clear the input you just submitted,
close a menu), give it its own instant with `onFlush` (EF-8). The compiler can't tell a reset from a write that should
wait with the rest, such as a tab highlight that moves with its page, so it's your call.

```rx
// submit a todo: the input clears now, the row shows as a guess until the server answers
let t = text
onFlush(() => { text := "" })
addTodo(t)
```

**Actions started together end together.** Two actions that one handler starts, or that two effects or two components
start after the same change, are one change: none of their plain writes shows until the last one ends. A later click is
not held by them. When one run starts them, the checker may flag the calls
([`STARTED_TOGETHER`](diagnostics.md#started_together)). It can't when two components do, since each is right alone. To
keep them apart:

- **To load, write one equation for each read.** Each shows, or fails, when its own answer arrives, and an old answer is
  dropped. Give each its own `loading` and `errored`: what one region reads shows as one.

  ```rx
  component Lane(props: { name: string }) {
    cards = await fetchCards(props.name)
    {errored fallback(e) { <p>{e.message}</p> } {
      {loading fallback { <p>loading</p> } { <ul>{for c in cards { <li>{c.title}</li> }}</ul> }}
    }}
  }
  ```

- **For independent saves, capture each argument before scheduling the call.** For example,
  `let t = text; onFlush(() => { send(t) }); text := ""` sends the original text. Reading `text` inside
  `onFlush` would send the cleared value. Each action still commits its own writes together.
  The starting action's `affects` no longer covers those calls, so its `pending?` can clear while they run.

If both results must appear together, keep the calls in one action or use
`await Promise.all([take(), put()])` and handle failures together.

## 1. Reading from the server: an equation

```rx
forecast = city == "" ? null : city.length < 3 ? throw TooShort(city) : await fetchForecast(city)
```

- It is asked again whenever its inputs change. An answer to an older question is thrown away when it lands
  (R-4), so a stale answer can never show. Nothing to guard.
- An arm that isn't taken asks nothing (E-11): the empty and the too-short city send no request.
- While a new answer is on its way, everything that reads `forecast` keeps showing the last one (the change is held,
  H-2). To show that work is going on, read ahead: `pending? forecast` is `true` while it's in flight, and
  `latest city` is what was typed.
- The first load has nothing to show yet: wrap the readers in `loading fallback { <p>loading…</p> } { … }`. To
  show the fallback again each time a key changes (a new selection, not a refinement), use `loading on(selected)`.
- An answer read outside the region that loads it (elsewhere on the page, a count, a button's `disabled`) needs a
  value before it lands, or every one of those readers waits with it, and so does every reader of a store over it.
  Give the answer its value where it's declared: `messages key id = await fetchFolder(name) -> []`. To tell "not
  loaded" from "empty", keep the answer and lay the store over it:

  ```rx
  source folderAns = await fetchFolder(name) -> null           // null until the first answer (R-7)
  messages key id = folderAns ?? []                            // the store the page reads and the guesses go on
  ```
- **Several questions in one equation**: `cards = await Promise.all(ids.map(id => fetchCard(id)))`. They are asked at
  once and answer together, in order. The first refusal fails them all, unless each item catches its own:
  `ids.map(id => loadOrNull(id))` with `fn loadOrNull(id: number) => await fetchCard(id) catch => null`. When `ids`
  changes, **every** item is asked again, the ones already shown too. For a list that grows, give each row a component
  with its own equation (`card = await fetchCard(props.id)`), or let the function you call keep its answers. The promises are
  written there, in the call. For any other way to wait, declare a JS function that takes the list:
  `export pure fn settled<T>(asks: Promise<T>[]): Promise<Settled<T>[]>`, then `await settled(ids.map(id => fetchCard(id)))`.
- A `fn` whose body awaits answers later, and reading it is asking: `{load(id)}` and `title={load(id)}` each ask on
  their own. Inside a closure or in the middle of another `fn` it is refused (`LATER_NOT_LIFTED`): ask in an equation,
  or give each item a component that asks.

### Showing answers as they arrive

One input can ask two questions. To show each answer as soon as it arrives, read `pending? latest x` and `latest x` on
**that equation**. Use plain reads where the pair must agree.

```rx
import pure { stock, price } from "warehouse"
export default component App() {
  source item := ""
  units = item === "" ? "-" : (await stock(item) catch => "offline")
  cost = item === "" ? "-" : (await price(item) catch => "offline")
  quantity = pending? latest units ? "checking" : latest units
  amount = pending? latest cost ? "checking" : latest cost

  <label>Item<input value={latest item} onInput={e => { item := e.currentTarget.value }} /></label>
  <output id="stock">{quantity}</output>
  <output id="price">{amount}</output>
  <output id="together">{units}/{cost}</output>
}
```

If the price arrives first, it shows while stock still says `checking`. The last output keeps the previous pair until
both arrive. `pending? cost` would include that wait. `pending? latest cost` tracks the price request itself.

If stock must also **retry independently**, replace the last output with these two lines. A plain read of the pair
would keep the retry's `affects` active until the whole pair could update.

```rx
<output id="together">{quantity}/{amount}</output>
<button disabled={quantity !== "offline"} onClick={() => { affects units; refresh units }}>Retry stock</button>
```

### When one answer starts the next request

Feed the first answer into the second equation with a **plain read**. Use
`latest` for display. A request made from `latest item` could use the old
item while a new lookup is pending.

```rx
import pure { findItem, warehouse } from "stockroom"

export default component App() {
  source code := ""
  item = code === "" ? null : (await findItem(code) catch => null)
  location = item ? (await warehouse(item.id) catch => null) : "-"
  checking = pending? latest location
  looking = pending? latest item
  shown = latest item
  result = latest location

  <label>Code<input value={latest code} onInput={e => { code := e.currentTarget.value }} /></label>
  <output>{looking ? "looking" : shown ? shown.name : (latest code) === "" ? "-" : "missing"}</output>
  <output>{looking ? "-" : checking ? "checking" : (result ?? "offline")}</output>
}
```

Type a code and the outputs read `looking` and `-`. When the item arrives, its name appears beside `checking`. A failed
lookup shows `missing` and never asks the warehouse. A failed warehouse request keeps the name.

## 2. Failures: a region where they're read

A **read** that failed is shown by an `errored` region where it's read. A **write** that failed is the client's own
state: a plain source the action's `catch` writes, shown beside the thing it failed on (section 3).

- `errored fallback(e) { <p>failed: {e.message}</p> } { … }` shows a failure in place of the content under it.
  Give each answer's readers their own, so one failure never takes down what doesn't read it. What needs several
  answers fails when any of them fails: put those readers in a region of their own.
- **A handler reads what its region shows** and passes it on as plain values. One that reads an answer its region
  doesn't show takes that answer's failure too, and no region can show it there: the read throws.
- `catch` follows an `await` and nothing else: `await fetchUser(id) catch (e: NotFound) => null` makes that rejection
  the answer. Use it when a rejection means something the page shows as data (missing, empty), not to hide a failure.
- **A failure the server rendered keeps its message only if you declared its class.** For any other error the fallback
  shows `Internal Server Error` in production, also after hydration, so that a database error or a path never reaches
  the page. The same request made in the browser shows its own message. To send one, declare it beside the function:
  `export error Offline()` and `rejects(Offline)` in its `.d.rx`.
- **A command that you start and don't await.** With `rejects(…)` in its declaration, dropping its promise is refused
  (`REJECTION_DROPPED`). With no `rejects(…)`, the check assumes nothing, and a failure is only an unhandled rejection
  in the console. Declare what your API can refuse.
- A rule the user breaks (a field left empty) is a value, not a failure: `fn problem(s) => s.name == "" ? "Name is
  required" : ""`, shown next to the field.
- An answer that means "missing" can be a failure you declare: `export error NotFound(id: number) => …`, and
  `found(await fetchUser(id), id)` with `fn found(it, id) => it == null ? throw NotFound(id) : it`.
- Retry is `refresh x`. It is quiet (AC-4): the failure stays on screen until the new answer replaces it (H-12).

### Showing a retry in progress

Use `affects` before `refresh` to show that the same question is being asked again.

```rx
// Visible retry
import pure { forecast } from "./weather"
export default component App() {
  source city: string := ""
  weather = city === "" ? null : (await forecast(city) catch => "unavailable")
  waiting = pending? weather
  <main>
    <label>City<input value={latest city} onInput={e => { city := e.currentTarget.value }} /></label>
    <p>{waiting ? "Updating" : weather}</p>
    <button disabled={waiting || (latest city) === ""}
      onClick={() => { affects weather; refresh weather }}>Retry</button>
  </main>
}
```

If the service also needs an attempt number, advance it with `attempt := n => n + 1`.
[Functional updates](diagnostics.md#lost_update) compose across overlapping requests.

## 3. Writing to the server: an action

```rx
export source profile: Profile = await loadProfile()   // a source with a question: it can take a guess
export source saveError: string := ""

export action save(next: Profile) {
  guess profile := next        // shows now; reverts by itself if the save fails
  saveError := ""              // no failure yet: this is what stays if the save works
  guess saveError := ""        // optional: hide the old message now
  affects profile                   // `pending? profile` is true until the save ends
  try {
    let answer = await saveProfile(next)
    profile := answer               // the truth
  } catch (e) {
    saveError := e.message          // the message shows as the guess reverts
  }
}
```

An action whose `await` rejects ends there: the guesses revert and the message shows in the same frame.

**Clear the message at the start of the action, with a plain write.** Two other places lose a message (S-guess-error-1):

- After the `await`. With two saves out, the later one can fail first, and the earlier one's success then wipes its
  message.
- In an `onFlush` with a plain `saveError := e.message` in the `catch`. If the body throws before its first `await`, the
  clear runs after the message.

`guess saveError := ""` is a choice. It hides the old message now and ends with the action. Without it the message stays
up until the save ends, which suits a row that keeps its retry button. It does not replace the plain write: without that
one, the old message comes back after a save that worked. If two saves both fail, the last failure to arrive shows.

When several actions write one message, a plain write waits for all of them that are still out (H-2). To show each
failure as it arrives, put both the clear and the message in an `onFlush` (S-flush-2).

A handler can be the action itself, with no keyword: an arrow that writes `guess`, declares `affects`, or both writes and
awaits is an action (AC-1b). Declare a named `action` when you call it from more than one place.

An action catches its own failures, because the handler that starts it does not wait for it. When another action awaits
it, the inner one may hand a failure on: `action save(next: Profile) rejects(Declined) { … }`, and the caller's
`try { await save(p) } catch (e: Declined) { … }` handles it. Whoever calls it must await it, or return it, before
waiting for anything else. A call that drops the promise is [`REJECTION_DROPPED`](diagnostics.md#rejection_dropped).

An action's body is **one change**: every plain write in it is held until the body returns (AC-1). Pick the write by
what the screen should do:

| You want | Write |
| --- | --- |
| Show a value now, and take it back if the action fails | `guess x := v` (x is a source or an equation) |
| `pending? x` true while the action runs | `affects x` |
| Land a UI write now and keep it (close a menu, clear an input) | `onFlush(() => { x := v })` (EF-8) |
| Record the server's answer | `x := answer` after the `await` |
| Show why it failed | `try { … } catch (e) { error := e.message }` |

A plain write before the `await` of a declared `action` compiles with advice, `WRITE_BEFORE_AWAIT`: it shows only when
the work ends. Keep it when it belongs with the answer. Otherwise use `onFlush` or `guess`. The same goes for a write
beside a prop that starts the work: `onFlush(() => { props.onClose() })`.

### What an action remembers

A parameter or a local is the value it was when the action took it, records and lists included, whatever was written to
the store meanwhile (SC-2d).

- **Plain data only.** An object with a function or a getter, a class instance, a `Map` or a `Date` stays the live
  object, so take the field you need: `let title = form.title`.
- **A copy is not the row.** Compare by id: `rs.filter(r => r.id != row.id)`, not `r != row` (`KEPT_IDENTITY`).
- **To read the value as it is now**, read the source again after the `await`: `rows[i].title`.
- A list of 10,000 rows takes about 7 to 20 ms to copy. Pass an id when you don't need the list.

To guess a value a component gets as a prop, guess its own equation of it: `shown = props.title`, then
`guess shown := t` in the action. A prop itself is read-only (O-4), and the guess shows wherever the child reads `shown`.

### Guesses go on the answer

A guess belongs to its action. The server's answers are the stores the screen reads, and a write
guesses on them, as the server will make them:

1. **Guess on every store the write shows in.** An edit is a path guess on its row (`guess issues[i].title := t`), at
   an index the handler works out from the screen and passes in. An add, a removal or a move is a function guess on
   each list it changes (`guess open := rs => moved(rs, m)`). A title shown in a list row and in a detail heading is
   two guesses, one on each answer.
2. **Then re-ask every answer you guessed on** (`refresh issues`), after the `try`, accepted or refused. Without
   it the guess leaves with its action and the old answer is back; `GUESS_WITHOUT_REFRESH` says so where nothing else can
   ask again. The guesses stay
   until the new answers land (D-34), so the change never blinks out and never shows twice. A refusal can mean that the
   list on screen was out of date, and its message shows with the fresh one.
   When the answers are in other files, or you cannot name them all, refresh the function that asks: `refresh
   fetchIssues` asks again every list on the page that called it (AC-4a).
3. **A row that wasn't on screen to guess** (the handler's index was -1: a filtered-out row, a list still loading)
   gets the server's answer as a guess after the `await`, until the re-ask lands:
   `if (i < 0) { guess issues := rs => rs.map(x => x.id == r.id ? { ...x, title: r.title } : x) }`.

```rx
export source filter := "open"
issues key id = await fetchIssues(filter)
detail = selected == null ? null : await fetchIssue(selected)

export action rename(id: number, title: string, i: number) {    // i: the row's index on screen, from the handler
  try {
    if (i >= 0) { guess issues[i].title := title }
    guess detail.title := title
    let r = await renameIssue(id, title)
    if (i < 0) { guess issues := rs => rs.map(x => x.id == r.id ? { ...x, title: r.title } : x) }
  } catch (e) {
    renameError := e.message
  }
  refresh issues
  refresh detail
}
```

- **Don't lay lists of your own over the answers by hand**, and don't keep a list of pending ids with your own revert.
  Deciding when an accepted write may leave such a list is where apps go wrong. When users write one list again while
  earlier writes are out, use `createEdits`, below.
- **A new row** is a placeholder guessed into the list it will join, under a key minted in the handler. It has no
  controls until the server gives its id, and the re-ask replaces it.
- **When the server answers a kind of row in several fetches** (one list per status, per folder, per page), each fetch
  is its own keyed store with its own `loading` value and `errored` region. A move guesses the list it leaves and the
  list it joins. Then re-ask **every list the row can be in**: another write of the same row may have moved it.
- **Work out positions in the handler and pass them in**, with ids, titles and other plain values, not rows (R-8).
- **After the `await`, take only what is the server's.** A plain write into an answer takes the server's reply and the
  answer's own value at the write (`x := rs => …`, rows found by id), never a row the handler saw (`STALE_CAPTURE`).
- **A failure is the client's, not a guess.** It must outlast the action, so it is a plain source.
- **Show that something is in flight**: `guess issues[i].saving := true`, or `pending? issues` with `affects issues`.

### When a guess holds

The screen a guess is on waits for its action to end: it shows the guesses, then the truth, in one frame (H-11).

- **Two writes on one list end together.** A declined one stays until the other ends. Writes on different rows' paths
  stay apart. If your page does this, see the next section.
- **A new question for a guessed answer waits for the write.** Switching a filter or a selection re-asks the answer, so
  the switch holds until the action ends. Keep the switch and the write in different clicks.
- **A guess on a value loading a new question** composes on the previous answer, and the new answer replaces it (D-34).
  Keep the control under the value's `loading` boundary, or `disabled={pending? x}` (`GUESS_WHILE_LOADING`).

### Several edits out at once

Guesses on one list end together, so a refused edit stays on screen while another is still out. When users can do that,
keep each edit as data of its own over the newest answer. `createEdits`
([packages/edits](../packages/edits/README.md), a package you build from this repository) does it:

```rx
import { createEdits } from "@reactivescript/edits"

edits = createEdits({ key: filter, read: fetchIssues, save: sendChange, apply: changed })
issues key id = edits.value                       // the newest answer, with every edit still out done to it
failed key id = edits.failed                      // one entry for each refusal, until it is dismissed

<button onClick={() => { edits.run({ kind: "remove", id }) }}>delete</button>
```

A refused edit leaves the list at once and shows in `edits.failed`, whatever else is out. An accepted one stays until an
answer asked after it arrives, so an older answer cannot take it off. If the list cannot be asked again, that is
`edits.refreshError`: the edit was still saved.

`save` is one function. To choose between two writes, choose in it:
`fn send(op: Change) => op.join ? joinShift(op.id) : leaveShift(op.id)`, then `save: send`.

A refusal can mean the list on screen is out of date (someone else took the last place). `edits.failed` shows the
refusal, but the list is not asked again unless you do it: `edits.reload()`, from an action that awaited the edit.

```rx
action change(op: Change) {
  try { let ok = await edits.run(op); if (!ok) { edits.reload() } } catch (e) { }
}
```

You write `apply(value, op, key)`, one edit done to an answer. It can run on an answer that already has the edit, so say
where things end up (`open` is now false), not how far they move (`count + 1`), and look rows up by id. Create the edits
in the component that should still show a failure after an editor has closed. The server must read its own writes: the
package's README has this and its other limits, and [examples/edits](../examples/edits) is an app on it.

### Data belongs with its lifetime

A `source` can be declared in a module, a component or a region. Give each value one lifetime:

- **The app.** What every page shares (the signed-in user, a setting the whole app reads): a module.
- **The visit.** What a page asks for, its guesses, the writes made on it, their errors, and its inputs: the page's
  component, asked when the page opens, gone when it closes. Don't move them to a module with a counter that reloads
  them on each visit: the last visit's inputs and errors then show on the next.
- **The screen.** What copies what is shown: the region that shows it. A store a write guesses on is not screen state,
  since the write can outlive the region. It lives with the page.

- **A write whose answer is the new value** (a save that returns the saved settings) writes that answer and re-asks
  nothing.
- **A count in a tab** copies the rows on screen, so it is an `effect` in a component inside the list's region
  (`<OpenCount n={rows.length} … />` under the list's `loading`), not beside the list: outside the region it waits
  for every re-ask of the list and misses the guesses the rows already show.

## 4. Things that look like bugs and aren't

- **A plain write in an action doesn't show until the server answers.** Use `guess` or `onFlush` (the table above).
- **A declined row guess stays until another action's re-ask lands.** See "When a guess holds" above.
- **A click waits for an action it has nothing to do with.** A plain write to a source an action in flight has
  written or guessed joins that action's hold (H-2): a "dismiss" button that clears the action's error waits for the
  server. Keep such a write off the action's sources, or make it an `onFlush` run.
- **A new filter's list doesn't show until an action ends, though its answer has arrived.** The action read
  `latest filter` while the filter was changing, and so joined that change (R-12). Read `filter`, or pass the value in.
- **`await navigate(…)` in an action commits what the action wrote so far.** A navigation's promise settles only
  when the new page commits, so the action's held writes commit at that `await` (AC-1m), and the rest of the action
  is a new hold. A library marks such promises (libraries.md).
- **A failure stays up while its retry is in flight.** That's H-12. To show `loading…` instead, put
  `loading on(k)` above the `errored`.
- **The server accepted, and the screen went back to the old value.** The action guessed on one question and
  refreshed another, or none. A guess ends with its action; only a new answer for the question it guessed on shows
  what the server took. Refresh every question you guessed on: a guess on one item's own question needs that
  question re-asked, not only the list's.

## 5. Plain handlers

A handler that writes and awaits is an action (AC-1b), so it never lands a write early by accident. A write before
its `await` is a compile error (`HELD_WRITE`), because it would wait for the server: make it `guess` if it shows
while the work runs, `onFlush` if it is a reset, or declare the action if it should wait. Plain handlers are for
local state: typing, toggles, selection.

A run never sees its own writes: after `x := v`, reading `x` in the same run gives the old value (W-4), and the
compiler refuses it (`STALE_OWN_READ`). Keep the value in a local: `let n = count + 1; count := n; log(n)`.

## 6. Effects: acting on a value as it changes

`effect (a, b) { … }` runs its block with the inputs' values as `$0`, `$1`. Prefer an equation for anything that is
a value; an effect is for sending a value somewhere else (a parent's `on…` handler, `log`, a JS module). The compiler
holds you to it: a block that writes a source declared beside it from what it reads (`effect (a) { b := $0 * 2 }`) is
`EFFECT_RELAY_TEAR` — write `b = a * 2`. And the block sees only what the effect names: a changing value it reads that
is not an input is read as it stood then (the compiler says so, as advice); read it through `$n`, or say `peek(x)`.

Use `effect changes` when the current value is already on screen and only
later changes should trigger work. For example, a search page can open with
a saved query and report subsequent edits.

```rx
effect changes (query) { log("edited " + $0) }
```

The first successful read sets the baseline. A returned cleanup runs before replacement and on disposal, just as it does
for ordinary effects. Use at least one input.

- **When an ordinary effect runs**: once when its component appears, then after any change in which an input's value differs from
  the value the block last received (EF-2). The same value again is not a change. It runs after everything has
  settled, against what is on screen, and its writes are a new change of their own.
- **Loading inputs**: an input that is loading (a first load, or a re-ask after its inputs changed) is pending, and
  the block does not run until the answer lands (R-2). The effect doesn't hold the screen while it waits.
- **Failing inputs**: while an input has failed, the block doesn't run (EF-2a). The failure shows in the region that
  reads it, not in the effect. The next answer runs the block again.
- **Guesses**: an input computed from a `guess` write fires as soon as the guess shows, and again with the old
  value if the guess reverts (EF-2). It doesn't wait for the action to end.
- **Lifetime**: an effect lives as long as its component. When the component goes away the effect stops, and its
  cleanup (a function the block returns) runs; nothing it would have seen later reaches it. State that must outlive
  a page belongs in a component that stays (pass it down, report changes up with an `on…` handler).
- **Order**: two effects that fire in the same change run in no promised order (EF-6).

## 7. Forms

A draft seeded once from loaded data is a source in the form's component, seeded with `peek`:
`source name := peek(props.initial.name)`. It belongs to the user from then on; a save never resets it.
