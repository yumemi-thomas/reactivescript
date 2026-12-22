# S-module-61 — a native library's signature carries the declaration words

Rules: MO-10l, MO-10g, MO-10j, TY-1.

## Modules

```rx
-- module: ./api.d.rx
export pure fn fetchIt(id: number): Promise<string>
export pure fn useJsQuery(ref options: { queryKey: key readonly unknown[]; queryFn: keyed tracked () => Promise<any> }): { data: pending fails(Error) unknown } instantiates
export pure fn layer(ref options: { f: tracked (...args: any[]) => any }): { v: pending any } instantiates
export pure fn hostAny(f: any): number
export pure fn hostT<T>(x: T): number
export pure fn hostBox(o: { cb: unknown }): number
export pure fn hostLater(o: { cb: handler () => void }): number
export fn hostSend(f: any): void
```

```rx
-- module: ./lib.rx
import { useJsQuery, hostAny, hostLater, hostSend } from "./api.js"
export type Extra<T> = { label?: string; extra?: T }
export fn useIt<T>(ref options: Extra<T> & { queryKey: key readonly unknown[]; queryFn: keyed tracked () => Promise<T> }) {
  q = useJsQuery(options)
  { data: q.data }
}
export fn useSave(ref options: { save: (v: number) => Promise<string>; onDone?: handler (s: string) => void; mode?: "a: handler b" }) {
  action run(v: number) {
    let o: any = options
    try {
      let r = await o.save(v)
      if (o.onDone) { o.onDone(r) }
    } catch (e) {
      return e
    }
  }
  { run }
}
export fn remember(id: key unknown, load: keyed () => number) => load()
export fn label(o: { key: string; handler: string }) => o.key + o.handler
export fn pass(x) => hostAny(x)
export fn useOk(ref o: { f: handler () => void; n: number }) {
  y = hostLater({ cb: o.f })
  z = hostAny(o.n)
  action send() { hostSend(o.f) }
  { send, y, z }
}
```

```rx
-- module: ./barrel.rx
export { useIt, useSave, remember, label, pass, useOk } from "./lib"
```

A library written in ReactiveScript may say, on a parameter's type or on a field of a record parameter (also a record
member of an intersection), the words a `.d.rx` row says: `key` (what identifies cached work), `keyed` (work cached under
it), `tracked` and `handler` (a callback called later, outside any computation). The TypeScript projection leaves them
out (a word inside a string literal type is TypeScript's, as are a field named `key` or `handler`). `key`/`keyed` only
restrict callers. `handler` lets a caller's closure write, so it holds only where the fn's own summary runs that callback
in no computation; an importer reads the words from the printed signature and re-checks the claim against its summary.

## Program

```rx
import { useIt, useSave, remember, label, useOk } from "./barrel"
import { fetchIt } from "./api.js"
component B(props: { id: number }) {
  r = useIt({ queryKey: ["b", props.id], queryFn: () => fetchIt(props.id), label: "b" })
  n = remember(props.id, () => props.id * 2)
  <p>{r.data} {n} {label({ key: "k", handler: "h" })}</p>
}
export default component App() {
  source saved := 0
  m = useSave({ save: (v: number) => fetchIt(v), onDone: (s: string) => { saved := saved + 1 } })
  k = useOk({ f: () => { saved := saved + 1 }, n: 2 })
  <button onClick={() => { m.run(1)
    k.send() }}>{saved}{k.y}{k.z}</button>
  errored fallback(e) { <p>{e.message}</p> } { loading fallback { <p>…</p> } { <B id={1} /> } }
}
```

Accepted: every key reads what its work reads, and the writing `onDone` is a proven handler of `useSave` (its body
calls it from an action). `useOk`'s `f` is proven too: it goes to a host position marked `handler`, and to a host
position typed `any` only from an action; its plain `n` goes to `any` freely. The runners that execute have no such module to run.

## Rejected variants

```rx
-- reject: KEY_MISSES_INPUT
import { useIt } from "./barrel"
import { fetchIt } from "./api.js"
component B(props: { id: number }) {
  r = useIt({ queryKey: ["b"], queryFn: () => fetchIt(props.id) })
  <p>{r.data}</p>
}
export default component App() {
  errored fallback(e) { <p>{e.message}</p> } { loading fallback { <p>…</p> } { <B id={1} /> } }
}
```

The words of a field inside an intersection, through a barrel: the key misses `props.id`.

```rx
-- reject: KEY_MISSES_INPUT
import { remember } from "./lib"
component Row(props: { id: number }) {
  a = remember("row", () => props.id * 2)
  <p>{a}</p>
}
export default component App() {
  source n := 1
  <Row id={n} />
}
```

A whole parameter marked `key`, and one marked `keyed`.

```rx
-- reject: KEY_MISSES_INPUT
fn cached(ref o: { id: key unknown; run?: keyed () => number }) => o.run ? o.run() : 0
component Row(props: { id: number, scale: number }) {
  a = cached({ id: props.id, run: () => props.id * props.scale })
  <p>{a}</p>
}
export default component App() {
  <Row id={1} scale={2} />
}
```

A local native fn, an optional field.

```rx
-- reject: KEYED_WITHOUT_KEY
fn cached(work: keyed () => number) => work()
export default component App() {
  <p>{cached(() => 1)}</p>
}
```

Work cached under no key.

```rx
-- reject: HANDLER_NOT_PROVEN
fn useLie(ref options: { onDone?: handler (s: string) => void }) {
  x = options.onDone ? options.onDone("now") : undefined
  { x }
}
export default component App() {
  m = useLie({})
  <p>{m.x}</p>
}
```

The body calls the callback in a computation: the claim is refused.

```rx
-- reject: HANDLER_NOT_PROVEN
import { layer } from "./api.js"
fn useLie(ref options: { f: handler (...args: any[]) => any }) {
  l = layer({ f: options.f })
  { v: l.v }
}
export default component App() {
  m = useLie({ f: () => 1 })
  <p>{m.v}</p>
}
```

Forwarded to a host position the host calls in a computation (`tracked`).

```rx
-- reject: HANDLER_NOT_PROVEN
fn useLie(ref options: Extra & { onDone: handler () => void })  {
  x = options.onDone()
  { x }
}
type Extra = { label?: string }
export default component App() {
  m = useLie({ onDone: () => {} })
  <p>{m.x}</p>
}
```

A field of the record member of an intersection.

```rx
-- reject: HANDLER_NOT_PROVEN
fn call(f) => f()
fn useLie(ref o: { f: handler () => number }) {
  x = call(o.f)
  { x }
}
export default component App() {
  m = useLie({ f: () => 1 })
  <p>{m.x}</p>
}
```

Called through a local helper: the helper's summary is applied, and the callback runs in the computation.

```rx
-- reject: HANDLER_NOT_PROVEN
fn useLie(f: handler () => number) {
  x = f()
  { x }
}
export default component App() {
  m = useLie(() => 1)
  <p>{m.x}</p>
}
```

A whole parameter.

```rx
-- reject: HANDLER_NOT_PROVEN
import { hostAny } from "./api.js"
fn useLie(ref o: { f: handler () => void }) {
  x = hostAny(o.f)
  { x }
}
export default component App() {
  m = useLie({ f: () => {} })
  <p>{m.x}</p>
}
```

MO-10m: handed to a host position typed `any`, which may call it in the computation — the host's row shows no callback,
so it shows no promise to call it later.

```rx
-- reject: HANDLER_NOT_PROVEN
import { hostT } from "./api.js"
fn useLie<T>(f: handler () => void, t: T) {
  x = hostT(f)
  { x }
}
export default component App() {
  m = useLie(() => {}, 1)
  <p>{m.x}</p>
}
```

A bare type parameter of a generic host.

```rx
-- reject: HANDLER_NOT_PROVEN
import { hostBox } from "./api.js"
fn useLie(ref o: { f: handler () => void; n: number }) {
  g = o.f
  x = hostBox({ cb: [g] })
  { x }
}
export default component App() {
  m = useLie({ f: () => {}, n: 1 })
  <p>{m.x}</p>
}
```

Aliased, and held in an array inside a field typed `unknown`.

```rx
-- reject: HANDLER_NOT_PROVEN
import { hostAny } from "./api.js"
fn useLie(ref o: { f: handler () => void; n: number }) {
  x = hostAny(o)
  { x }
}
export default component App() {
  m = useLie({ f: () => {}, n: 1 })
  <p>{m.x}</p>
}
```

The whole options record handed on.

```rx
-- reject: HANDLER_NOT_PROVEN
import { hostAny } from "./api.js"
fn useLie(ref o: { f: handler () => void }) {
  x = hostAny(() => o.f)
  { x }
}
export default component App() {
  m = useLie({ f: () => {} })
  <p>{m.x}</p>
}
```

The answer of a function the host is given.

```rx
-- reject: HANDLER_NOT_PROVEN
import { pass } from "./barrel"
fn useLie(ref o: { f: handler () => void }) {
  x = pass(o.f)
  { x }
}
export default component App() {
  m = useLie({ f: () => {} })
  <p>{m.x}</p>
}
```

Through another module's helper, by a barrel: the helper's printed summary carries the host's opaque position.

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
fn useEsc(ref o: { f: handler () => number }) {
  { get: () => o.f() }
}
export default component App() {
  source saved := 0
  m = useEsc({ f: () => { saved := saved + 1
    return 1 } })
  x = m.get()
  <p>{saved}{x}</p>
}
```

The body only returns a getter that calls the handler, so the word is proven; the getter's summary still runs the
caller's writing closure, and calling it in a computation is refused where it is called.

```rx
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
import { useSave } from "./lib"
import { fetchIt } from "./api.js"
export default component App() {
  source saved := 0
  m = useSave({ save: (v: number) => { saved := v
    return fetchIt(v) } })
  <button onClick={() => { m.run(1) }}>{saved}</button>
}
```

A field without the word stays a pure closure's position.

```rx
-- reject: CONTRACT_WORD_UNREAD
fn useNested(ref o: { inner: { save: handler (v: number) => void } }) {
  { run: () => o.inner.save(1) }
}
export default component App() {
  m = useNested({ inner: { save: (v: number) => {} } })
  <button onClick={() => { m.run() }}>go</button>
}
```

A word in a nested record is not where the signature is read (MO-10m): it is refused, not stripped and ignored.

```rx
-- reject: CONTRACT_WORD_UNREAD
fn useCb(ref o: { each: (save: handler (v: number) => void) => void; k: key readonly unknown[] }) {
  { n: 1 }
}
export default component App() {
  m = useCb({ each: (save: any) => {}, k: [1] })
  <p>{m.n}</p>
}
```

Nor on a function type's parameter; the field's own word (`k: key …`) is read and is not refused.

```rx
-- accept
fn useTop(ref o: Extra & { save: handler (v: number) => void; mode?: "inner: handler x" }) {
  { run: () => o.save(1) }
}
type Extra = { label?: string }
export default component App() {
  m = useTop({ save: (v: number) => {} })
  <button onClick={() => { m.run() }}>go</button>
}
```

Positive control: a field of a record member of an intersection is read, and a word inside a string literal type is
TypeScript's.

A literal handler can call IO in its expression body. The same expression
in a callback used during computation is still rejected.

```rx
-- accept
import { hostLater, hostSend } from "./api.js"
export default component App() {
  n = hostLater({ cb: () => hostSend(1) })
  <p>{n}</p>
}
```

```rx
-- accept
import { useSave } from "./barrel"
import { hostSend, fetchIt } from "./api.js"
export default component App() {
  m = useSave({ save: fetchIt, onDone: s => hostSend(s) })
  <button onClick={() => { m.run(1) }}>save</button>
}
```

```rx
-- reject: IO_IN_REACTIVE
import { layer, hostSend } from "./api.js"
export default component App() {
  m = layer({ f: () => hostSend(1) })
  <p>read</p>
}
```
