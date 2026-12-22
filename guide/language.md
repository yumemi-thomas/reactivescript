# The language

Look things up here. [Write an app](app.md) comes first. See [async](async.md) for server work, the
[reference](reference.md) for the grammar and the rules, and [diagnostics](diagnostics.md) for fixes.

## Modules

```rx
import pure { fetchUser } from "./api"     // a loader: callable anywhere, re-asked when its inputs change
import { saveUser } from "./api"           // io: callable only in imperative code (handlers, actions, effects)
import { Avatar } from "./Avatar.rx"       // another .rx module
export default component App() { … }       // the entry module's default component is mounted
```

A relative path like `./features/cart` tries `cart.rx`, then `cart/index.rx`. `./features/cart/` selects the folder.
Write `.js` when JavaScript and ReactiveScript share a name. For a local TypeScript helper such as `format.ts`, use
`import pure { format } from "./format"` if it only computes.

A feature's `index.rx` can list its public names: `export { createCart, add as addItem } from "./model"`, and
`export type { Item } from "./model"`. A re-export makes no local name. Types can refer to each other across files. A
cycle of runtime imports is an error. For a public npm entry, see [native packages](packages.md). A JavaScript library
is declared once in a [`.d.rx`](libraries.md) and then used like .rx.

A file's top level is imports, exports and declarations. A `source` at the top level is app state; inside a
component it is that instance's state. On the server each request runs the app on its own, so top-level state, and
what an equation there made (`client = createClient()`), is never shared between two users. A variable in a JavaScript
module is. Only the block that declares a source writes it: importers, props, function parameters and contexts are
read-only, at every path into a store. To let other code write it, hand it an action that does (`export action
select(id) { selected := id }`, or an action passed as a prop or provided in a context).

## Declarations

```rx
source count: number := 0                  // state; written only with `:=` in imperative code
source user = await fetchUser(id)          // state with a question: re-asked when `id` changes
double = count * 2                         // an equation: always equal to its right side, never written
label = `${user.name} (${count})`
rows key id = items                        // a keyed collection (rows keep identity by `id`)
{ name, age = 0 } = user                   // destructuring: one equation per name, each keeps updating
fn area(w: number, h: number): number => w * h       // a pure function
action save(n: string) { … }               // writes and awaits (async.md)
component Row(props: { item: Item }) { … }
error NotFound(id: number) => `no issue ${id}`       // an error class; `NotFound(3)` makes one
type Item = { id: number; name: string }
```

Bare `x = e`, or `const x = e`, at the top level or in a component is always an equation. `let` there is refused: a value
that changes is a `source`. In a handler or an action, `let` and `const` are snapshots, as in JS. That holds for
destructuring too. A rest, `{ id, ...rest } = props`, is the other fields (Solid's `omit`) and keeps updating. Bound
equations run even without readers. Only the selected arm of `c ? a : b` runs.

A source can hold a function: `source format: (n: number) => string := n => str(n)`. Writing a function runs it on the
old value, so store another one with `format := () => other`. When a view or an equation calls `format`, every function
stored in it must only compute (`IO_IN_REACTIVE`).

## Calculations

For a short calculation, use `fn area(w: number, h: number) => w * h`. A longer one names its steps, and answers with
`return` or its last expression. Each call computes a step at most once.

```rx
export fn grade(scores: number[], pass: number): string {
  if (scores.length == 0) { return "none" }
  const best = Math.max(...scores)
  return best >= pass ? `passed with ${best}` : "failed"
}
```

Use it in a view, a handler or another calculation, in any module. An equation such as `label = grade(scores, 10)`
updates when `scores` changes. Every way through a body answers. For a loop use `map`, `filter` or `reduce`, whose
callbacks can have the same braces.

For several results, return a record.

```rx
export fn estimate(count: number, fit: number) {
  const sheets = Math.ceil(count / fit)
  return { sheets, spare: sheets * fit - count }
}
```

Use `order = estimate(copies, 8)` and read `order.sheets`. For a record with its own state, actions or live fields, see
[reusable state](#reusable-state).

## Passing callbacks

A helper can take its effect from a callback. The checker follows which arguments the helper calls, even
when another module forwards them or a package exposes the helper through a barrel.
If a setup helper invokes a named function that reads a context, provide that context where
the helper runs. Passing a function to a helper that ignores it adds no requirement.

```rx
fn apply<T, U>(value: T, transform: (x: T) => U) => transform(value)
fn later(f) => x => f(x)

source count := 2
source saved := 0
action save(n: number) { saved := n }

double = apply(count, x => x * 2)
saveLater = later(save)
action submit() { apply(count, save) }
action submitDouble() { saveLater(double) }
```

An equation such as `bad = apply(count, save)` would write as it computes, so it is refused. Creating `saveLater` is
safe, and calling it takes a handler or an action. A function that writes is a value like any other: hand it on, keep it
in a record, or choose one (`save: isNew ? create : update`, or `fn send(op: Change) => op.isNew ? create(op.item) :
update(op.item)`). Only the call is checked. A closure that reads local state cannot be stored where it would outlive
that state.

For a loader that returns a promise, use `item = await apply(id, load) catch => null`.
A helper can also handle the rejection itself with a final expression such as
`fn loadOrZero(id, fetchItem) => await fetchItem(id) catch (e: Offline) => 0`.
Other failures still reach the caller.

Collection callbacks run synchronously. Use `[...xs].sort(compare)` for a sorted copy. A list is changed in place
(`push`, `sort`) only where the function owns an unshared copy: `let next = [...xs]; next.push(x); xs := next`.

## Reusable state

Declare a factory with `fn`. Its final expression is the public value. The caller binds the call once.

```rx
// selection.rx
export fn createSelection<T>(initial: T) {
  source selected: T := initial
  action choose(item: T) { selected := item }
  { selected, choose }
}
```

```rx
// main.rx
import { createSelection } from "./selection.rx"

export default component App() {
  fruit = createSelection("apple")
  <button onClick={() => { fruit.choose("pear") }}>{fruit.selected}</button>
}
```

Each call owns its state. Keeping the returned object keeps a live view of its fields.
Read `fruit.selected` anywhere in the owning view and call `fruit.choose` from a handler.
Writing `fruit.selected := "pear"` is an error. To keep a particular value, snapshot
the field itself, as in `source original := peek(fruit.selected)`.

A `ref` parameter, state, an effect or nested setup makes a function a factory. So does publishing a local equation by
name: `fn maximum(xs: number[]) { top = Math.max(...xs); top }` hands out the live `top`. For the number alone, write
`fn maximum(xs: number[]) => Math.max(...xs)`.

A plain argument seeds a factory once. Use a `ref` parameter for an input that changes, as in
`createResource(ref page: number, ref query: string)`. When the calling branch closes, its effects clean up, and
reopening it makes a fresh instance. See [the user directory](../examples/factories/main.rx) and
[its six factories](../examples/factories/models.rx).

For one instance per item of a list, write a row list. Each element gets its own row, made when the element
appears, kept while it stays (wherever the list moves it) and disposed when it leaves, as a view's `for` row is:

```rx
rows = for id in ids {
  source open := false
  action toggle() { open := !open }
  { id, open, toggle }
}
```

`rows` is the list of the rows' values, here `rows[0].toggle()` or `rows.map((r) => r.open)`. A row list is an
equation's whole right side. Bind an instantiation in the row before using it (`c = counter(id); c`). Rows are kept
by element. When a row has its own state and updates can replace records, give the list a unique, stable field
as its key. For example, with `source rows key id := initial`, both `rows := fresh` and
`rows := rs => rs.map(r => ({ ...r, done: true }))` keep each surviving row's draft as it moves.
Changing the id starts a fresh row. Filtering keyed rows keeps their identity. Fixed lists and scalar ids
already have stable identity.
A row ends before the component does, so a row cannot be stored in the component's sources. A list whose rows are
JavaScript results with fields that hold (a query per row) is refused for now: read each one in its own component.

### State per identity

A component keeps its state when a prop changes: it is the same instance, only its input moved. A page that shows
one issue at a time (`id` from a route param or a selection) keeps its sources, its `peek` seeds, its guesses and the
writes of an action still out when `id` moves from #1 to #2. To give each identity its own state, say what the
component lives by, with `key`:

```rx
component IssueRoute() {
  params = useParams({ from: "/issues/$id" })
  <IssuePage key={params.id} id={params.id} />
}
```

While the key keeps its value (`Object.is`) the component stays, with its state. When it changes, the old one ends: its
effects clean up once, its guesses go, and an action it started that lands later writes nothing the new one shows. The
new one starts fresh: sources initialized again, `peek` seeds read again, effects run first again. Going back to an
earlier id makes another fresh one, as reopening a branch does. The key is a string or a number: a record or a list is
refused (`KEY_NOT_SCALAR`), so write `key={user.id}`, not `key={user}`. This does not depend on a router: `remountDeps` in TanStack Router does
the same for a route. See [S-region-18](../scenarios/S-region-18.md).

- `<Page key={id} />` is short for a row of a one-element list, `{for k in [id] { <Page /> }}` (RG-2e). Write the long
  form to give the identity to several elements, or to a region with sources of its own.
- While the next page loads, the old one stays on screen, and what a user types into it then is lost with it, even if
  they go back before the new one has loaded. Put a `loading` in the component, or `loading on(id) fallback { … }`
  around it, so the old page leaves at once. See [S-region-19](../scenarios/S-region-19.md).
- `key` is not a prop: the component does not get it, so pass the id as well if it needs it. A component that has a
  prop named `key` is refused (`KEY_IS_IDENTITY`): rename the prop, or pass it in a spread, `{...{ key: v }}`.
- On an element, `<li key={…}>`, `key` is an ordinary attribute. The rows of a list are kept by the list:
  `source rows key id := …`.

## Expressions

Use `String(n)` or a template literal for a label and `str(x)` for JSON.
`Number(text)` converts numeric input. Blank text gives `0` and malformed text gives `NaN`.
For a quantity, check `Number.isInteger(n) && n > 0` after converting it.
`Number.isFinite`, `Number.isNaN`, `Number.isInteger` and `Number.isSafeInteger` test the value
as given. For example, `Number.isInteger("4")` is false. `Boolean(x)` tests truthiness.
`String` and `Number` take primitives, so pick a field first on an object.
`Array.isArray(x)` tells a list from a single value, and TypeScript narrows by it.

Use `Math.max(...xs)` or `Math.min(...xs)` with numbers. The empty results are `-Infinity` and
`Infinity` respectively. Use `Math.max(0, ...xs)` for a floor of zero. The other operations
are `Math.abs`, `ceil`, `floor`, `round`, `sign`, `trunc` and the constants `Math.PI` and `Math.E`.
For randomness, import a JavaScript function and call it in a handler or action.

`x == null` and `x != null` cover `null` and `undefined` and nothing else, so an id of `0` is there. `===` tells the two
apart. A branch that tests one name this way, `{if task != null { … }}`, narrows it as `{if task { … }}` does, and
`{if task { … }}` also skips `0` and `""`.

Regular expressions are JavaScript's: `/^\d+$/.test(text)`. One with the flag `g` is written where it is used, in
`replaceAll`, `matchAll`, `match` or `split`.

A long expression may continue on a line starting with `.`, `?.`, `&&`, `||`, `??` or
the `?` of a conditional. Keep `-` and `<` on the preceding line, since they can start a new expression or JSX.

TypeScript's, minus assignment operators (`=`, `+=`, `++`), `this`, `function`, `async` and `new` on reactive
values. Arrays and strings have their usual methods: `xs.filter(f)`, `xs.map(f)`, `xs.findIndex(f)`, `xs.some(f)`,
`xs.length`, `s.trim()`. Added forms:

| Form | Meaning |
| --- | --- |
| `await e` | the answer to `e` (in an equation: re-asked when inputs change, stale answers dropped) |
| `await Promise.all([a, b])`, `await Promise.all(xs.map(f))` | several questions asked at once, answered together (written with its `await`); in an equation, all are asked again when an input changes |
| `pending? x` | `true` while `x` is being re-asked or written by an action in flight |
| `latest x` | the value `x` is moving toward (what was typed, before the answer lands) |
| `peek(x)` | `x` read once, without depending on it |
| `await e catch (err) => alt` | `alt` is the answer when the `await` rejects (only after an `await`) |
| `c ? a : throw NotFound(id)` | a failure as a value of an arm |
| `use name` / `provide name = e` | context: the nearest provision above, read-only (provide actions to let readers write) |
| `{ [K]: e, … }` | a field keyed by an imported value (a library's brand symbol), read once where the record is made; `K` is an import or a path of one (E-13) |

## Markup

A component body is declarations, then markup. JSX is verbatim; control flow is braced:

```rx
component IssueList(props: { issues: Issue[] }) {
  source open := true
  <section>
    <button data-testid="toggle" onClick={() => { open := !open }}>toggle</button>{" "}
    {if open {
      <ul>
        {for it in props.issues {
          <li data-testid="issue">#{it.id} {it.title}</li>
        }}
      </ul>
    } else {
      <p>hidden</p>
    }}
    {loading fallback { <p>loading…</p> } { <Details /> }}
    {errored fallback(e) { <p>failed: {e.message}</p> } { <Details /> }}
  </section>
}
```

- `{if c { … } else { … }}`, `{for x in xs { … }}`, `{loading … { … }}`, `{errored … { … }}` inside an element;
  the same without the outer braces at a block's top level. Each body may start with its own declarations.
- Text follows JSX: line breaks between elements are not text. Write `{" "}` for a space between elements.
- Events: `onClick={() => { … }}`, `onInput={(e) => { name := e.target.value }}`. An input shows a source with
  `value={name}`.

## Imperative code

Handlers, `action` bodies and `effect` apply blocks:

```rx
<button onClick={() => { count := n => n + 1 }}>+</button>

effect (count) { log($0) }   // runs after `count` changes; `$0` is its value (async.md §6)
```

- A write is `x := v`, `x.field := v`, `xs[i].done := v`, or functional `x := old => …` (applied to the slot as it
  stands at the write).
- `let`/`const` (destructuring too: `let { a, b } = pair` takes snapshots), `if`, `try`/`catch`/`finally`, `return`,
  `throw` and the loop `for (const x of xs) { … }` work as in TypeScript (no `while`).
- A `let` of the same body takes a new value with `=`: `let total = 0`, then `total = total + n` in a loop, a branch or
  a `try`. A closure cannot assign a local of the body around it. In a loop that writes a source, use such a local, or
  write functionally (`total := t => t + x`).
- Use `log(…)` for output. Browser globals such as `document` and `window` are outside RX.
  Import a function from a `.js` module to work with them.
- Reading a source gives its value at the start of the run: after `x := v`, `x` still reads the old value. Keep the
  new value in a local (`let n = count + 1; count := n`).
- `await` is a statement: `await save(x)` or `let r = await load(x)`. A handler that writes and awaits is an action,
  with the rules in `async.md`.

For an input handler, `let text = e.currentTarget.value` captures the text
as typed. A direct read after a wait, in a local closure or in `onFlush`
uses the captured element and sees its value at that later time. Passing
the event elsewhere can lose the browser's dispatch target. Pass the text
or element itself when calling a deferred helper.

A source seeded from a fixed equation (`k = 3`, then `source z := k`)
needs no `peek`, including when the signature proves the import fixed.
Use `ticks = counter` for a live value. Use `source ticks := peek(counter)`
only when an independent, initially matching value is intended.

## Components

```rx
component Card(props: { title: string; children: View }) {
  source open := false
  <div onClick={() => { open := !open }}>
    <h2>{props.title}</h2>
    {if open { {props.children} }}
  </div>
}
```

`props.x` stays live: don't copy it into a source unless you mean a one-time seed (`source draft := peek(props.x)`).
Destructured props stay live too: `component Card({ title, open = false })` or `{ title } = props` (RG-4b). Pass
the rest on with a spread, `<button {...rest}>` or `<Inner {...rest} />`: later attributes override it, as in JSX.

A prop that takes a handler is named `on…` and typed as a function: `props: { onPick: (id: number) => void }`, passed
as `<Row onPick={id => { selected := id }} />` and called from the component's own handlers (`props.onPick(id)`).

A prop can also be a component. Type it `Component`, with the props you will give it, and apply it by its tag (RG-4e):

```rx
component Star(props: { size: number }) { <i style={{ fontSize: `${props.size}px` }}>★</i> }
component Plain(props: { size: number }) { <i>·</i> }

component Button({ icon: Icon = Plain, label }: { icon?: Component<{ size: number }>; label: string }) {
  <button><Icon size={12} /> {label}</button>
}
export default component App() {
  source starred := false
  <Button label="Save" icon={starred ? Star : Plain} />
}
```

`<props.icon size={12} />` works as well. An optional one that was not given renders nothing; test it with
`if props.icon { … }` or `!Icon`. When the value names another component, the old one leaves and the new one starts
afresh. Give it by name, by `cond ? A : B`, or from a prop of your own; it is not kept in a source or a record.
