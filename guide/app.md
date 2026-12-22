# Write an app

This page is enough for most apps. The rest is for looking things up: [the language](language.md),
[async](async.md), [server functions](server.md), [the rules on one page](reference.md) and [a fix for each diagnostic](diagnostics.md).

## Set up

A project is a Vite project. `vite.config.mjs`:

```js
import solid from "@solidjs/vite-plugin";

export default { plugins: [solid()] };
```

The plugin finds `@reactivescript/compiler` beside it for the `.rx` files. `index.html` holds `<div id="app"></div>` and
`<script type="module" src="/main.js"></script>`, and `main.js` mounts the page:

```js
import { createApp } from "@reactivescript/runtime";
import main from "./app.rx";

const app = createApp({ root: document.getElementById("app") });
app.mount(main(app));
```

`npx rx-tsc --noEmit` checks the `.rx` files and their types. [examples/desk](../examples/desk) is a whole app set up
this way.

## The first page

Put this in `app.rx`. Declarations come first, then the markup.

```rx
fn clean(text: string) => text.trim().toLowerCase()

export default component App() {
  source draft := ""
  source tags: string[] := []
  tag = clean(draft)
  canAdd = tag !== "" && !tags.includes(tag)

  <label>Tag<input value={draft} onInput={e => { draft := e.currentTarget.value }} /></label>
  <button disabled={!canAdd} onClick={() => {
    tags := [...tags, tag]
    draft := ""
  }}>Add</button>
  <output>{tags.join(", ")}</output>
}
```

| Write | For |
| --- | --- |
| `source x := v` | state. Give an empty list or a `null` its type: `source tags: string[] := []`. Rows with an id: `source rows: Row[] key id := []` |
| `y = f(x)` | a value that follows what it reads. `const y = f(x)` is the same |
| `x := v`, `rows[i].done := true`, `x := old => old + 1` | a write, in a handler or an action |
| `fn f(a: string): number => …` | a calculation. A longer one takes `{ … }` with `const`, `if` and `return` |
| `action save(id: number) { … }` | code that writes or waits, called from a handler |
| `component Row(props: { task: Task; onPick: () => void }) { … }` | a part of the page. `props.task` stays live |
| `{if c { … } else { … }}`, `{for t in tasks { … }}` | control flow in markup |

In a handler or an action, `let`, `const`, `if`, `for (const x of xs)` and `try` are TypeScript's, and a `let` can be
assigned again with `=`. State is written with `:=`.

A `for` row is read-only. For `source tasks key id := …`, call `finish(t.id)` from the row's button.
The action updates the current list, so a removed task stays removed.

```rx
action finish(id: number) {
  tasks := xs => xs.map(x => x.id === id ? { ...x, done: true } : x)
}
```

Test for a missing value with `== null` or `!= null`, in markup too: `{if task != null { … }}`. It covers `undefined`
(what `find` answers), and an id of `0` or an empty string counts as there.

## Ask the server

Describe the server's JavaScript once, in a `.d.rx` beside it. `pure fn` only reads and can be asked again. A plain
`fn` changes something. A module that has TypeScript types needs no such file. With no HTTP API to call, write the server's
side in `.rx` too: [Server functions](server.md).

```rx
// api.d.rx, beside api.js
export type Task = { id: number; title: string }
export pure fn fetchTasks(list: string): Promise<Task[]>
export pure fn fetchCount(list: string): Promise<number>
export fn saveNote(text: string): Promise<string>
export fn moveTask(id: number, to: string): Promise<void>
```

Say what a command changes with `updates(…)`: `export fn moveTask(id: number, to: string): Promise<void>
updates(fetchTasks, fetchCount)`. The compiler then tells you of every action, in any file, that calls `moveTask` and
leaves an old answer on the page.

An equation with `await` asks again whenever its inputs change and drops late answers. You need no sequence number,
cancel flag or effect.

```rx
import pure { fetchTasks, fetchCount } from "./api"

const LISTS = ["today", "later"]

export default component App() {
  source list := "today"
  tasks = await fetchTasks(list)
  counts = await Promise.all(LISTS.map(name => fetchCount(name)))

  <nav>{for name in LISTS { <button onClick={() => { list := name }}>{name}</button> }}</nav>
  {errored fallback(e) { <p role="alert">{e.message}</p> } {
    {loading fallback { <p>loading</p> } {
      <h1>{list} {pending? tasks ? "…" : ""}</h1>
      <ul>{for t in tasks { <li>{t.title}</li> }}</ul>
      <p>{counts.join(" + ")}</p>
    }}
  }}
}
```

- What reads an answer needs a `loading` and an `errored` around it, or values of its own:
  `n = await fetchCount(list) -> 0 catch => -1` is `0` until the first answer and `-1` after a failure.
- While a new answer is on its way, the page keeps the old one and changes in one step. `pending? tasks` says so.
  `loading on(list) fallback { … } { … }` shows the fallback for each new list.
- Several equations are asked together. For several questions in one, `await Promise.all([…])`. It asks every one of
  them again when one input changes. For a list that grows, give each row a component that asks its own question.
- A request that needs a choice goes in its arm: `rows = id == null ? [] : await fetchRows(id)`.

## Change something on the server

An action is one change: a plain write in it shows when the whole action is done. Choose by page.

| The page | Write |
| --- | --- |
| Saves one thing, and shows that it is saving | `affects x` and `pending? x`, below |
| Shows the change before the server answers, in one list or several | `guess`, then `refresh` **every** answer you guessed on |
| Lets users change one list again while earlier changes are out, and each can be refused alone | [`createEdits`](async.md#several-edits-out-at-once) |

**One save.** `affects stored` makes `pending? stored` true until the action ends. The text stays editable.

```rx
import { saveNote } from "./api"

export default component App() {
  source text := ""
  source stored := ""
  source failure := ""
  saving = pending? stored
  action save(sent: string) {
    affects stored
    failure := ""
    guess failure := ""
    try {
      const answer = await saveNote(sent)
      stored := answer
    } catch (e) { failure := e.message }
  }
  <input value={text} onInput={e => { text := e.currentTarget.value }} />
  <button disabled={saving} onClick={() => { save(text) }}>Save</button>
  <p>{saving ? "saving" : failure !== "" ? `not saved: ${failure}` : stored}</p>
}
```

**Guess, then refresh.** A `guess` shows now. It leaves by itself when the action ends, as the fresh answers arrive.
Accepted or refused, the page ends on what the server says, and there is nothing to undo by hand. Each guess needs its
`refresh`: without one the guess still leaves, and the page goes back to the old answer though the server took the
change. In this example, without `refresh later`, the task would be in neither list. The compiler says so
([`GUESS_WITHOUT_REFRESH`](diagnostics.md#guess_without_refresh)) where it can see that nothing else asks again.

```rx
import pure { fetchTasks } from "./api"
import { moveTask, Task } from "./api"

export default component App() {
  today key id = await fetchTasks("today") -> []
  later key id = await fetchTasks("later") -> []
  source failure := ""
  action postpone(task: Task) {
    guess today := rows => rows.filter(t => t.id != task.id)
    guess later := rows => [...rows, task]
    failure := ""
    guess failure := ""
    try { await moveTask(task.id, "later") } catch (e) { failure := e.message }
    refresh today
    refresh later
  }
  {errored fallback(e) { <p role="alert">{e.message}</p> } {
    <ul id="today">{for t in today { <li>{t.title} <button onClick={() => { postpone(t) }}>later</button></li> }}</ul>
    <ul id="later">{for t in later { <li>{t.title}</li> }}</ul>
  }}
  <p role="alert">{failure}</p>
}
```

**Clear the last message at the start, with both lines.** `failure := ""` is what stays when the save works.
`guess failure := ""` hides the old message now. Not after the `await`: an earlier save that succeeds late would then
wipe the message of a later one that failed ([Writing to the server](async.md#3-writing-to-the-server-an-action)).

`onFlush(() => { … })` is for the write that must show at once and stay: clear an input, close a menu. If every write of an action is in an `onFlush`, use `guess` or `affects` instead.

**Actions started in the same instant finish together.** A handler that starts one save for each row makes one change:
no plain write of any of them shows until the last one ends. To show each result as it arrives, give each start an
instant of its own: `for (const r of rows) { let id = r.id; onFlush(() => { save(id) }) }`. To load something, use one equation for
each read, not an action.

## Find a room and book it

The installed package `room-desk` has TypeScript types. `vacancies(room)` answers a number and only reads.
`book(room)` changes a reservation.

```rx
import pure { vacancies } from "room-desk"
import { book } from "room-desk"

export default component App() {
  source room: string := ""
  source query := ""
  source state: string := ""
  availability = query === "" ? "idle" : (await vacancies(query) catch => "error")
  info = pending? availability ? "checking" : availability
  busy = pending? state
  canBook = typeof info === "number" && info > 0 && !busy && state !== "booked"
  action request() {
    query := room
    affects availability
    refresh availability
    state := ""
  }
  action submit() {
    affects state
    try {
      await book(room)
      state := "booked"
    } catch {
      state := "failed"
    }
  }
  <main>
    <label>Room<input id="room" value={room} disabled={busy}
      onInput={e => { room := e.currentTarget.value; query := ""; state := "" }} /></label>
    <button id="find" disabled={busy || !room} onClick={request}>Find</button>
    <button id="book" disabled={!canBook} onClick={submit}>Book</button>
    <output id="status">{busy ? "booking" : state || info}</output>
  </main>
}
```

`refresh` asks the same question again, quietly. `refresh vacancies`, the function, does so for every answer that calls
it, in any file. `affects` beside it makes that visible as pending. If success should clear an
editable draft, [compare revisions](async.md#clearing-a-draft-after-a-successful-submit) so a later edit survives,
even when the user retypes the same text.

## Listen until unmount

Return the unsubscribe function from an effect. An action would return a promise, too late for cleanup.

```rx
import { listen } from "meter-api"

export default component App() {
  source total := 0
  effect () {
    return listen(packet => { total := n => n + packet.count })
  }
  <output id="total">{total}</output>
}
```

Packets with counts 1, 2 and 7 can arrive in one turn. `total := total + packet.count` would read the same old total
three times and leave 7. The updater leaves 10.

## What trips people up

- **A run sees the values it started with.** After `n := n + 1`, `n` still reads the old value. Keep the new one:
  `const next = n + 1; n := next; record(next)`.
- **Take what you need before an `await`**: `const id = props.task.id`. The compiler refuses a late read of a prop.
- **Lists are copied, then changed**: `rows := old => [...old, row]`, `[...rows].sort(compare)`.
- **Text stays text.** Convert it when you use it: `Number(text)`, and check `Number.isInteger(n)`.
- **A disabled button gets no click.** If Enter can submit too, put the guard in the action.
- **A page shown for one id starts over for the next** with `<TaskPage key={id} id={id} />`.
- **Key rows by a stable id.** With `source rows key id := …`, moving a row keeps its local state and input node.
  A reorder can preserve focus and the caret. Clicking a button can still move focus to that button.
- **A list inside an answer needs its own key**: `messages key id = thread.messages`, then `{for m in messages { … }}`.
  Without it every row is built again each time the thread is asked again.
- **Handler props start with `on`**: `<Row onPick={() => { choose(t.id) }} />`, and `props.onPick()` in the row.
- **Browser globals** (`document`, `window`, `Date`) are read in a JavaScript module you import.
- **Styles** go in one `<style>` beside the outer element. It styles the elements this component renders directly.
  Put rules for a child's elements in the child's `<style>`. Use `.app :global(.card)` only if you want to
  reach every `.card` under `.app`, including those in nested components.

## Check it

`npx rx-tsc --noEmit` checks the project, types included. An `error` stops it. A `warning` is advice about a page that
compiles and shows an old answer, loses an edit or looks idle: read each one. `npx rx-audit main.rx` lists the declarations and trust
decisions it used. `import pure` is your word that a read can be repeated: a promise type alone does not say so.
To share a contract for a package, see [declaring a library](libraries.md).
