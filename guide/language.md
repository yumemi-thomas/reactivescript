# .rx on one page

ReactiveScript is TypeScript's expressions and JSX, plus a few reactive forms spelled with words. It compiles to
Solid 2.0. This page is the whole working language; `async.md` is how to talk to a server; `reference.md` is the
grammar and the rules on one page. The rules cited (E-1, AC-3, …) are in full in `spec/`; you don't need them to write
code. When the compiler reports an error, `diagnostics.md` has its code: why, and the fix.

## Modules

```rx
import pure { fetchUser } from "./api"     // a loader: callable anywhere, re-asked when its inputs change (awaited only: `import reads`)
import { saveUser } from "./api"           // io: callable only in imperative code (handlers, actions, effects)
import { Avatar } from "./Avatar.rx"       // another .rx module
import * as Select from "./select.rx"      // its parts by one name: <Select.Root>, <Select.Item>; no value
export default component App() { … }       // the entry module's default component is mounted
```

`./api`, spelled so, is the app's injected API, `createApp({ api: { fetchUser, saveUser } })`, and no file to run.
Its types are a file: `api.d.ts` beside the module (`export declare function fetchUser(id: number): Promise<User>`),
which `rx-tsc`, the editor and `vite build`'s type check read — without it they stop at `TS2307: Cannot find module
'./api'`. A module of your own is imported with its extension (`"./api.js"`), and needs nothing given.

A Solid library (solid-primitives and the like) is declared once in a `.d.rx` and then used like .rx: `libraries.md`.

A JavaScript namespace import (`import * as v from "valibot"`, `v.object(…)`) is refused: a namespace names a module's
components and types, not its values. Import the names you call, `import pure { object, string } from "valibot"`, and
call them so; a name your module declares too is imported under another, `email as vEmail`, which the message prints.

A file's top level is imports, exports and declarations. A `source` at the top level is app state; inside a
component it is that instance's state. Only the block that declares a source writes it: importers, props, function
parameters and contexts are read-only, at every path into a store. To let other code write it, hand it an action that
does (`export action select(id) { selected := id }`, or an action passed as a prop or provided in a context).

Under `vite dev`, saving a `.rx` file replaces the program in place: the page is not reloaded, and every `source`
whose declaration you did not edit keeps its value (what you typed, the row you opened); a question shows its last
answer while it asks again. A source you edited starts from its new initializer, and so does one with several live
instances (a component rendered twice, a source in a `for` row); the console says which (spec/14).

## Declarations

```rx
source count: number := 0                  // state; written only with `:=` in imperative code
source user = await fetchUser(id)          // state with a question: re-asked when `id` changes
double = count * 2                         // an equation: always equal to its right side, never written
label = `${user.name} (${count})`
rows key id = items                        // a keyed collection (rows keep identity by `id`)
{ name, age = 0 } = user                   // destructuring: one equation per name, each keeps updating
fn area(w: number, h: number): number => w * h       // a pure function
fn cut(s: string, n?: number): string => s.slice(0, n ?? 80)   // `cut(s)`: n is undefined. Last, never `ref`, no default
fn first<T>(xs: T[]): T | undefined => xs[0]         // generic; a call infers T
type Render<T> = (r: { item: T }) => View            // a generic type
component List<T>(props: { items: T[]; children: Render<T> }) { … }   // a generic component; the tag infers T, no <List<Row>>
fn slope(a: Point, b: Point) {                       // and one that names what it uses: in any order, each evaluated when read
  rise = b.y - a.y
  run = b.x - a.x
  run == 0 ? 0 : rise / run
}
action save(n: string) { … }               // writes and awaits (async.md)
action mint(): number { … }                // answers at the call, never waits (async.md, AC-1i)
component Row(props: { item: Item }) { … }
error NotFound(id: number) => `no issue ${id}`       // an error class; `NotFound(3)` makes one
type Item = { id: number; name: string }
```

There is no `let` at the top level or in a component: a value that changes is a `source`, and one computed from
others is an equation. Bare `x = e` is always an equation and `let x = e` (in imperative code) always a snapshot, as
in JS; that holds for destructuring too. Mutation is only `:=` and `guess`. A rest, `{ id, ...rest } = props`, is the other fields
(Solid's `omit`) and keeps updating too. Equations are lazy and exact: an arm of `c ? a : b` that isn't taken isn't evaluated.

## Expressions

TypeScript's, minus assignment operators (`=`, `+=`, `++`), `this`, `function`, `async`, `new` but for `new
Date(…)`, and `as` outside imperative code: in an equation or the view a value has the type it was made with — a list,
a record or a literal written out takes its type right there (`["todo", "done"] as Col[]`, `{ … } as const`); for any
other value give the type where the value is declared (`source s: Status := …`, a parameter, a fn's result) or narrow with a fn, `fn
asStatus(v: string): Status => v == "open" ? "open" : "closed"`; in a handler or an action, `(e.target as
HTMLInputElement).value` is written as in TypeScript. Nor computed keys (`{ ...u, [r]: 0 }`): a record's keys are names, which paths, rows
and the types follow; write the one entry as a path, `guess unread[r] := 0` or `unread[r] := 0`. An arrow whose body
is braces is a block when it holds statements and a record otherwise: `its => { ...its, name: n }` is a record (as
`its => ({ ...its, name: n })`, which reads the same in JavaScript); `() => {}` is the closure that does nothing, and
braces that hold only names (`x => { a }`) are refused — JavaScript reads them as a block, so write `x => ({ a })`.
Numbers, regular expressions and operators are JavaScript's: `1e3`, `.5`, `0x1F`, `1_000`, `10n`, `/a+b/g`, unary
`+`, `~`, `typeof`, `void`, `**`, `&`, `|`, `^`, the shifts, `in`, and the comma in parentheses; `??` beside `||` or
`&&` needs parentheses, as in JavaScript, and `--x` is refused (it is not `-(-x)`). Arrays and strings have their usual methods: `xs.filter(f)`, `xs.map(f)`, `xs.findIndex(f)`, `xs.some(f)`,
`xs.length`, `s.trim()`. Added forms:

| Form | Meaning |
| --- | --- |
| `await e` | the answer to `e` (in an equation: re-asked when inputs change, stale answers dropped) |
| `pending? x` | `true` while `x` is being re-asked, or while an action that says `affects x` runs (a write after the action's `await` alone does not make it so: `PENDING_NEVER`) |
| `latest x` | the value `x` is moving toward (what was typed, before the answer lands) |
| `peek(x)` | `x` read once, without depending on it |
| `await e catch (err) => alt` | `alt` is the answer when the `await` rejects (only after an `await`) |
| `c ? a : throw NotFound(id)` | a failure as a value of an arm |
| `use name` / `provide name = e` | context: the nearest provision above, read-only (provide actions to let readers write) |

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
  `{for (x, i) in xs { … }}` names the row's index too: where the row stands now, a number that follows a move
  (Solid's `<For>` index), so a keyed row can say which it is (`disabled={i == 0}`) without searching the list.
- Text follows JSX: line breaks between elements are not text. Write `{" "}` for a space between elements.
- `{e}` shows a string or a number as its text and, as in JSX, nothing for `undefined`, `null`, `true` and `false`
  (`({story.domain})` is `()` for a story with no domain). `{str(e)}` is the text of any value.
- Events: `onClick={() => { … }}`, `onInput={(e) => { name := e.target.value }}`. An input shows a source with
  `value={name}`.

## Imperative code

Handlers, `action` bodies and `effect` apply blocks:

```rx
<button onClick={() => { count := count + 1 }}>+</button>

effect (count) { log($0) }   // runs after `count` changes; `$0` is its value (async.md §6)
```

- A write is `x := v`, `x.field := v`, `xs[i].done := v`, or functional `x := old => …` (applied to the slot as it
  stands at the write).
- `let`/`const` (destructuring too: `let { a, b } = pair` takes snapshots), `if`, `try`/`catch`/`finally`, `return`
  and `throw` work as in TypeScript. There is no `while` (a step repeated until a condition holds is a fn that calls
  itself, `fn step(n: number): number => n < 3 ? step(n + 1) : n`, written once, `n := step(n)`), no `async` before an
  arrow (a closure that awaits is one already: `onClick={() => { let r = await f() … }}`), and no `onCleanup` (an
  effect's cleanup is what its block returns, `return () => clearInterval(t)`). A fn's parameter may be destructured,
  as a component's props are: `fn len({ x, y }: P) => …`.
- The loop is `for (const x of xs) { … }`, with one difference from JavaScript: **it visits what `xs` held when the
  loop started**. JavaScript's `for … of` reads the list as it goes, so a turn that pushes to the list it loops over
  is handed what it pushed; here the turns never see what the loop itself added or removed (a run does not see what
  it writes, and a loop's turns are one run). `for (const t of d.items) { d.items.push(copy(t)) }` in a store's
  setter doubles the list and ends. The list is read to its end first, so loop over a finite one. In a loop that
  writes a source, write functionally (`total := t => t + x`): a second turn reads what the first wrote.
- A `let` that holds a primitive is written again with `:=` by its own block's statements: `let s = 0; for (const x of
  xs) { s := s + x }; total := s` (not from a closure made there, and not a list or a record: make a new one, `let next =
  [...xs, x]`).
- `switch` is JavaScript's, with `break` (or `return`, `throw`) ending each case that has statements: a case that would
  run on into the next is refused, as JavaScript would run it on silently. There is no C-style `for (…; …; …)`: loop over
  the steps, `for (const i of Array.from({ length: n }, (_, k) => k))`.
- Of JavaScript's globals, `Math`, `Number`, `String`, `Boolean`, `JSON`, `Array.isArray`/`from`/`of`, `Object.keys` and
  its other reading statics, `parseInt`, `parseFloat`, `isNaN`, `isFinite`, `Date` and `console` are in scope (10 SV-7a);
  the clock (`Date.now()`, `new Date()`), `Math.random()` and `console` only in imperative code. `log(…)` prints in a
  development build. The platform's own objects and calls come in by their own names from `@reactivescript/std/platform`
  (`import { window, fetch, URL } from "@reactivescript/std/platform"`: `UNBOUND` prints the line): `window`,
  `document`, `location`, `history`, `navigator`, `localStorage` and `sessionStorage` are the browser's, read in a handler,
  an action or an effect's apply block (never in a view or an equation: nothing would read them again, and the server has
  none); `fetch`, `crypto`, `performance`, `Promise`, `structuredClone` and the classes `URL`, `URLSearchParams`, `Map`,
  `Set`, `FormData`, `Headers` are io, so made and called there too; `encodeURIComponent` and its kin only compute.
  Anything else from JS comes in through an import from a `.js` module.
- Reading a source gives its value at the start of the run: after `x := v`, `x` still reads the old value. Keep the
  new value in a local (`let n = count + 1; count := n`).
- `await` is a statement: `await save(x)` or `let r = await load(x)`. A handler that writes and awaits is an action,
  with the rules in `async.md`.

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

A component that shows its children with what it knows takes a view (RG-4c): the caller writes it as `{view (s) { … }}`,
with its own names, and it is owned where it is shown, at each place it is shown. `s.pressed` stays live, as a prop does.

```rx
component Toggle(props: { children: (s: { pressed: boolean }) => View }) {
  source lit := false
  <button onClick={() => { lit := !lit }}><props.children pressed={lit} /></button>
}
export default component App() {
  <Toggle>{view (s) { {if s.pressed { <b>On</b> } else { <i>Off</i> }} }}</Toggle>
}
```

`props.x` stays live: don't copy it into a source unless you mean a one-time seed (`source draft := peek(props.x)`).
Destructured props stay live too: `component Card({ title, open = false })` or `{ title } = props` (RG-4b). Pass
the rest on with a spread, `<button {...rest}>` or `<Inner {...rest} />`: later attributes override it, as in JSX.

A prop that takes a handler is named `on…` and typed as a function: `props: { onPick: (id: number) => void }`, passed
as `<Row onPick={id => { selected := id }} />` and called from the component's own handlers (`props.onPick(id)`).
