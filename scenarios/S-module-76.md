# S-module-76 — a word before a type is a word by where it stands

Rules: MO-10b, MO-10l, MO-10m, MO-10i, MO-10f, TY-1.

## Modules

```rx
-- module: ./api.d.rx
export type Mode = "status: pending review" | "handler (x) => y" | "io (x) => y"
export pure fn load(o: { "key: id": key number; run: keyed () => Promise<string> }): Promise<string>
export pure fn raw(id: number): Promise<string>
export pure fn named(o: { key: string; handler(x: string): void; io?: string }): { data: pending fails(Error) string; "fails: no": string } instantiates
export pure fn later(n: number): <T>(x: T) => void
export pure fn asked(n: number): <T>(x: T) => T
```

```rx
-- module: ./lib.rx
import { later, asked } from "./api.js"
export send = later(1)
export ask = asked(1)
export fn remember(id: key unknown, load: keyed () => number) => load()
export fn plain(id: unknown, load: () => number) => load()
```

The words `.d.rx` and `.rx` put before a type (`key`, `keyed`, `tracked`, `handler`, `io`, `ref`, `pending`, `fails(…)`,
and `draft` before a callback's parameter) are read where a type begins, once, in the type's own syntax. What a string
literal, a quoted key or a comment holds is TypeScript's, and so is a field, a method, a parameter or a type of that name.
A generic function type is a function type: `later(1)` answers a command, `send`, as it would without `<T>`.

## Program

```rx
import { load, raw, named } from "./api.js"
import { ask, remember } from "./lib"
component Badge(props: { label: "status: pending review" | "a: fails(Error) b"; "pending: no"?: string }) {
  <b>{props.label}</b>
}
component B(props: { id: number }) {
  q = await load({ "key: id": props.id, run: () => raw(props.id) })
  r = named({ key: "a", handler: (x: string) => undefined })
  n = remember(props.id, () => props.id * 2)
  <p>{q} {r.data} {n} {ask(1)} <Badge label="status: pending review" /></p>
}
export default component App() {
  errored fallback(e) { <p>{e.message}</p> } { loading fallback { <p>…</p> } { <B id={1} /> } }
}
```

## Rejected variants

```rx
-- reject: IO_IN_REACTIVE
import { send } from "./lib"
export default component App() {
  source n := 1
  x = send(n)
  <p>{n}{x}</p>
}
```

`send` answers nothing: a command, though its type is generic.

```rx
-- reject: KEY_MISSES_INPUT
import { load, raw } from "./api.js"
component B(props: { id: number }) {
  q = await load({ "key: id": 1, run: () => raw(props.id) })
  <p>{q}</p>
}
export default component App() {
  errored fallback(e) { <p>{e.message}</p> } { loading fallback { <p>…</p> } { <B id={1} /> } }
}
```

The quoted key `"key: id"` is a field, and what it holds is the key.

```rx
-- reject: CONTRACT_WORD_UNREAD
fn each(fs: (handler (x: string) => void)[]) => fs.length
export default component App() {
  <p>{each([])}</p>
}
```

A word inside an array's element: nothing reads it there, and TypeScript would be given it.

```rx
-- reject: KEYED_WITHOUT_KEY
fn cached(work: keyed <T>(x: T) => T) => work(1)
export default component App() {
  <p>{cached((x) => x)}</p>
}
```

A generic function is work the library caches like any other.
