# Server functions

A `server fn` runs on the server and is called like any function that answers later. There is no route to write, no
`fetch`, and no second set of types. [examples/inbox](../examples/inbox) is a whole app made this way.

If the server already has an HTTP API, describe the module that calls it in a `.d.rx` instead ([Write an app](app.md#ask-the-server)).

## Three files

**What only the server has**, a database or a secret, in a `.d.rx` beside its JavaScript. `server` keeps it off the page.
For a package or a typed file with no `.d.rx`, write the word on the import: `import server { query } from "./db.ts"`. Where
only server functions use an import that does not say it, the compiler tells you
([`SERVER_IMPORT`](diagnostics.md#server_import)).

```rx
// db.d.rx, beside db.js
export type Thread = { id: number; subject: string; status: string }
export error Closed(by: string)
export server pure fn readThread(id: number): Promise<Thread | null>
export server pure fn countOpen(): Promise<number>
export server fn updateStatus(id: number, status: string): Promise<void> rejects(Closed) updates(readThread, countOpen)
```

`pure` only reads. Without it the function changes something, and `updates(…)` says which answers that makes old.

**The server functions**, which the page may call. Check here who is asking and what they sent: anyone can send a request.

```rx
// server.rx
import server { readThread, countOpen, updateStatus } from "./db.js"

export error Missing(id: number) => `there is no thread ${id}`

export server fn thread(id: number) {
  const found = await readThread(id)
  if (found == null) { throw Missing(id) }
  return found
}
export server fn openCount() { return await countOpen() }
export server fn setStatus(id: number, status: string) { await updateStatus(id, status) }
```

**The page.** One that reads is a question, in an equation. One that changes something is called in an action.

```rx
// thread.rx
import { thread, openCount, setStatus, Missing } from "./server.rx"
import { Closed } from "./db.js"

export component ThreadPage(props: { id: number }) {
  t = await thread(props.id)
  source failure := ""
  action close() {
    failure := ""
    guess failure := ""
    try {
      try { await setStatus(props.id, "closed") } catch (e: Closed) { failure := `${e.by} closed it already` }
    } catch (e) { failure := e.message }
    refresh t
    refresh openCount
  }
  {errored fallback(e: Missing) { <p role="alert">{e.message}</p> } {
    {errored fallback(e) { <p role="alert">could not load</p> } {
      {loading fallback { <p>loading</p> } { <h2>{t.subject}</h2><button onClick={close}>Close</button> }}
    }}
  }}
  <p role="alert">{failure}</p>
}
```

`refresh openCount` asks again wherever the count is shown, in another file too. Without it the compiler says so: `setStatus`
calls `updateStatus`, which `updates(countOpen)`, which `openCount` reads
([`STALE_AFTER_UPDATE`](diagnostics.md#stale_after_update)).

## What crosses

- **Arguments and results are data**: text, numbers, booleans, `null`, lists and records of them. A function, a `Date` or
  another instance of a class is refused (`WIRE_VALUE`). Send a date as `d.toISOString()` or a number.
- **A failure you declared crosses with its fields**: an `error` of the `.rx`, or one of the `.d.rx`. Any other reaches the
  page as "Internal Server Error". What it was is printed on the server.
- **Every call can fail**, since the network can. An equation needs an `errored` around what reads it, an action a `try`.
- A server function may use functions, error classes, server functions and constants (`LIMIT = 50`) of any `.rx` file. An
  `.rx` file is on the page too, so a secret goes in a `server` JavaScript module.
- A server function reads its arguments, not the page: no `source`, context or equation computed from them
  (`SERVER_CAPTURE`). It answers with
  a value, and the action that awaited it writes it.

## Set up

Two files. There is no `index.html`, no entry and no server to write.

```js
// vite.config.mjs
import solid from "@solidjs/vite-plugin";

export default { plugins: [solid({ start: { nodeServer: true }, ssr: true, serverFunctions: true })] };
```

```jsx
// src/App.jsx: the page is the component `App` of app.rx
export { App as default } from "./app.rx?rx-lib";
```

`npx vite` serves it. `npx vite build` writes a server, and `node dist/server/node.js` runs it. The page comes from the
server with its answers in it, and the browser asks for none of them again.

For a page rendered in the browser only, keep `index.html` and `main.js` ([Set up](app.md#set-up)) and write `solid({
serverFunctions: true })`. In production, a server of yours then hands the requests under `/_server` to
`handleServerFunctionRequest` of `virtual:solid-server-function-handler`.

Without `serverFunctions: true` a build with a `server fn` stops: `"serverApp" is not exported by
SERVER_FUNCTION_IN_THE_BROWSER…`. Nothing would keep the function's body off the page.
