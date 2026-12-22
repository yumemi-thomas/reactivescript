# S-module-63 — a field keyed by a library's symbol: `[K]: e`

Rules: E-13, RG-6d, MO-8g.

## Modules

```rx
-- module: ./store.d.rx
// a library that recognizes its objects by a symbol-keyed field, as Formisch's methods read `form[INTERNAL]`
export const INTERNAL: unique symbol
export const keys: { readonly TAG: unique symbol }
export pure fn createStore(initial: number): { count: number } instantiates
export pure fn countOf(store: { count: number }): number
export fn describe(form: any): string
```

A JavaScript library may find its state on an object by a symbol: Formisch's
methods take the form a `createForm` returns and read `form[INTERNAL]`. A
record literal keys a field by a value with `[K]: e` (E-13). The key is read
once, where the record is made, so it is a value a JavaScript module exports
(a name an import binds, or a path of one, `[keys.TAG]`), never a name of the
program's own. In an instantiating function's record result (RG-6d) the
computed field is one of the instance's live fields, beside the named ones.

## Program

```rx
import { INTERNAL, keys, createStore, countOf, describe } from "./store.js"
fn createCounter(initial: number) {
  store = createStore(initial)
  count = countOf(store)
  doubled = count * 2
  { [INTERNAL]: store, count, doubled }
}
export default component App() {
  counter = createCounter(1)
  tagged = { [keys.TAG]: counter.count, label: "counter" }
  <p>{counter.count} {counter.doubled} {tagged.label}</p>
  <button onClick={() => { describe(counter) }}>describe</button>
}
```

The record `createCounter` ends in is the instance's object: `count` and
`doubled` read their equations where they are read, and `INTERNAL` holds the
store. `tagged` is an ordinary record (it is not a function's result), keyed
by a path of an import.

## Rejected variants

A key the program declares could change after the record is made:

```rx
-- reject: COMPUTED_KEY_NOT_IMPORTED
import { createStore } from "./store.js"
export default component App() {
  source key := "a"
  r = { [key]: 1 }
  <p>{r == null}</p>
}
```

```rx
-- reject: COMPUTED_KEY_NOT_IMPORTED
import { createStore } from "./store.js"
fn make(name: string) {
  { [name]: 1 }
}
export default component App() {
  <p>{make("x") == null}</p>
}
```

A key that names nothing:

```rx
-- reject: UNBOUND
export default component App() {
  r = { [MISSING]: 1 }
  <p>{r == null}</p>
}
```

A key is a name or a path of one, not an expression:

```rx
-- reject: PARSE
export default component App() {
  r = { ["a" + "b"]: 1 }
  <p>{r == null}</p>
}
```

The type side sees the library's symbol: a computed field of the instance is
typed by its value.

```rx
-- accept
import { INTERNAL, createStore, countOf } from "./store.js"
fn wrap(initial: number) {
  store = createStore(initial)
  { [INTERNAL]: store, total: countOf(store) }
}
export default component App() {
  w = wrap(2)
  <p>{w.total}</p>
}
```
