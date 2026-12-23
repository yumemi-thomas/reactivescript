# .rx diagnostics: every code and its fix

`rxc check` and the editor report a diagnostic as `file:line:column: error CODE [rule] message`. The message already
says what to do. This page says why, with a program that gets the code and the same program fixed, one section per
code. Codes keep Solid 2.0's names where Solid has the same check at run time (`REACTIVE_WRITE_IN_OWNED_SCOPE`,
`ASYNC_STORE_SETTER`, …), so a compile error here and a dev-mode warning from Solid mean the same thing.

The `[rule]` is the id of the rule in `spec/` (`grep -n "^- \*\*AC-1c" spec/*.md`). `reference.md` has every rule in
one line; you rarely need more than this page and that one.

Fences marked `rx advice` must compile and produce the advice in their heading.
Fences marked `rx before` get the section's code and fences marked `rx after` check clean: the compiler's tests run
every one of them (`compiler/tests/diagnostics_page.rs`). A fence may declare the modules it imports first, each after a line `-- module: ./ui.d.rx`, then `-- main` and the program. Fences with no mark are sketches the page cannot check (a type error is `rx-tsc`'s, and its tests check those).

## Parse errors: habits from JavaScript, React and Solid

A parse error names the habit it looks like, when it recognises one; otherwise its code is `PARSE`.

### PARSE

The text has no `.rx` reading at that point. The message says what the parser expected and quotes what it found.
`reference.md`'s grammar is the whole syntax. In a `.d.rx`, the first drafts of the placement words are refused with their spelling now: `carries` is
`renders(later)`, and `under(parent in component)` is `nests(component under parent)` (09 MO-11r). An `.rx` module is
imported for what it exports, never as `import "./x.rx"`, which is for a stylesheet or a polyfill (07 §1a).

Give an empty list its type at the binding, as in `items: string[] = []`. For a list in a record,
type the function's result with `fn make(): Row => ({ items: [] })`. Both check the initial value
against the type. RX has no `as` cast.

In a component, bind a value with `x = f(…)`. For a subscription that returns a cleanup, write
`effect () { return listen(accept) }`. See [the complete subscription](app.md#listen-until-unmount).

For a first answer and a rejection handler, put the initial answer before `catch`.
Write `v = await lookup(code) -> 0 catch => -1`. The initial answer covers the first wait and
the handler decides what to show if the request fails.

### NESTING_TOO_DEEP

The code nests more than 256 levels deep, counting brackets, operators, closures, blocks and markup together (11
CP-9a). Real modules stay far below it (the deepest in this repository counts 28); generated code and very long
chains reach it. A sum of a few hundred terms counts one level per `+`. Name an inner part and use the name: `let
part = …` in a handler, an equation (`part = …`) in a component, or a component for a deep stretch of markup. The
text past the limit is not read, so nothing else is reported for the module until it is split.

### ANALYSIS_TOO_DEEP

What the line reads goes through more than 256 values, one inside another: a chain of functions each calling the next
(`fn h0(f) => h1(f)`, `fn h1(f) => h2(f)`, …), records nested 128 deep, or closures returning closures (11 CP-9b).
The checker stops there instead of running out of stack or time, and the module is refused, not passed: nothing it
found before the cut is reported, and nothing after it is checked. Move part of the chain into a module of its own
and import its end: an import is read from that module's signature, once, so each module's chain counts on its own.
Splitting the chain inside one module (two fns, or two halves) does not help, since one module's names are read
through each other. A module that imports one refused this way is refused at that import ("./lib.rx was refused at the
analysis limit"): fix the module it names.

The body of a handler or an action has limits of its own: how often its blocks are read again, and how much is recorded
on the way. About 13 loops one inside another reach them, fewer when the inner ones make many calls. Move the inner loops
into an action of their own.

### JS_LOCAL

`let` and `var` declare locals in a handler, an action body or the body of a `fn`. A component and a module's top level
hold declarations: a value that changes is a `source`, one computed from others is an equation (E-1). `const x = e`
there is that equation, `x = e`: it keeps up with what it reads.

```rx before
export default component App() {
  let n = 1
  const d = n * 2
  <p>{d}</p>
}
```

```rx after
export default component App() {
  source n := 1
  d = n * 2
  <p>{d}</p>
}
```

### JS_FUNCTION

There is no `function`. A pure function is `fn`, code that writes or awaits is an `action`, code that renders is a
`component`.

```rx before
function twice(x) { return x * 2 }
export default component App() {
  <p>{twice(1)}</p>
}
```

```rx after
fn twice(x) => x * 2
export default component App() {
  <p>{twice(1)}</p>
}
```

### JS_RETURN

A component's body is its declarations, then its markup. There is no `return`.

```rx before
export default component App() {
  source n := 1
  return <p>{n}</p>
}
```

```rx after
export default component App() {
  source n := 1
  <p>{n}</p>
}
```

### JS_MARKUP

Markup is not a value: it stands in the view, not inside an expression. A list is `{for x in xs { … }}`, a condition
`{if c { … } else { … }}`, and a function that renders is a component. A route or an option that takes a component is given
its name: `component: Home`, not `component: <Home />`.

```rx before
export default component App() {
  source open := true
  source xs := [1, 2]
  <div>
    {open && <p>open</p>}
    <ul>{xs.map(x => <li>{x}</li>)}</ul>
  </div>
}
```

```rx after
export default component App() {
  source open := true
  source xs := [1, 2]
  <div>
    {if open { <p>open</p> }}
    <ul>{for x in xs { <li>{x}</li> }}</ul>
  </div>
}
```

### JS_NEW

`.rx` makes no object with `new`. A set of values is a list or a record of flags, and a map is a record, so that a write
to one entry wakes its readers. Any other object is made in JavaScript, in a function the module imports.

```rx before
export default component App() {
  source seen := new Set()
  <button onClick={() => { seen.add(1) }}>{seen.size}</button>
}
```

```rx after
export default component App() {
  source seen := []
  <button onClick={() => { if (!seen.includes(1)) { seen := [...seen, 1] } }}>{seen.length}</button>
}
```

### JS_API

`createSignal`, `useState`, `createMemo`, `useEffect` and the rest are spelled as declarations: `source x := v` is
state, `x = e` is a memo, `effect (x) { … }` is an effect. A name the module imports is not the habit: `[todos, setTodos] = createStore<Todos>(…)` with
`createStore` imported from a declared JS module is that library's call (its setter may hand a draft, 09 MO-10i).

```rx before
export default component App() {
  [n, setN] = createSignal(0)
  <button onClick={() => { setN(n + 1) }}>{n}</button>
}
```

```rx after
export default component App() {
  source n := 0
  <button onClick={() => { n := n + 1 }}>{n}</button>
}
```

### ASSIGNMENT

A source is written with `:=` as a statement, in a handler or an action (W-1). There is no `=`, `+=` or `++` on state.
To write from the value as it stands at the write, give a function: `n := v => v + 1` (W-6).

`x = e` is for a `let x` of the same body: `let total = 0`, then `total = total + n`, written out. A `const`, a
parameter, a prop and an import keep their value. A local of the function around is not assigned from a closure: use a
`for` loop, or `reduce`. Such a local holds data, not a function.

```rx before
export default component App() {
  source n := 0
  <button onClick={() => { n += 1 }}>{n}</button>
}
```

```rx after
export default component App() {
  source n := 0
  <button onClick={() => { n := v => v + 1 }}>{n}</button>
}
```

### REGEX_STATE

A regular expression with the flag `g` or `y` remembers where its last match stopped, so `test` answers differently the
second time. Write it where it is used, in `match`, `matchAll`, `replace`, `replaceAll`, `search` or `split`. To test a
string, drop the flag.

```rx before
const DIGIT = /\d/g
export default component App() {
  source text := "a1"
  <p>{DIGIT.test(text) ? "digit" : "none"}</p>
}
```

```rx after
const DIGIT = /\d/
export default component App() {
  source text := "a1"
  <p>{DIGIT.test(text) ? "digit" : "none"} {text.replaceAll(/\d/g, "#")}</p>
}
```

### REACTIVE_WRITE_IN_OWNED_SCOPE

A write happens in imperative scope only: a handler, an action, an effect's apply block (W-2). A closure created in a
component or an equation is a pure function (SC-3), so an arrow that writes needs a braced body in a handler position,
and a reusable writer is an `action`. Solid throws the same code at run time.

```rx before
export default component App() {
  source n := 0
  <button onClick={() => n := n + 1}>{n}</button>
}
```

```rx after
export default component App() {
  source n := 0
  <button onClick={() => { n := n + 1 }}>{n}</button>
}
```

```rx before
export default component App() {
  source n := 1
  reset = () => { n := 0 }
  <button onClick={reset}>{n}</button>
}
```

```rx after
export default component App() {
  source n := 1
  action reset() { n := 0 }
  <button onClick={() => { reset() }}>{n}</button>
}
```

## Writes

### WRITE_TO_NON_SOURCE

A factory exposes read-only fields. Call `counter.increment()` in the handler.
Taking a snapshot of the whole instance keeps the same accessors and permissions.

Only sources are written (W-1). An equation is always equal to its right side, and props, parameters and contexts are
read-only (O-4): the block that declares a source writes it, and others get an action that does.

```rx before
export default component App() {
  source n := 1
  double = n * 2
  <button onClick={() => { double := 4 }}>{double}</button>
}
```

```rx after
export default component App() {
  source n := 1
  double = n * 2
  <button onClick={() => { n := 2 }}>{double}</button>
}
```

A source imported from another module is written through an action that module exports (MO-2):

```rx
// store.rx
export source selected := 0
export action select(id: number) { selected := id }

// App.rx
import { selected, select } from "./store.rx"
export default component App() {
  <button onClick={() => { select(5) }}>{selected}</button>
}
```

A library may hand a callback a draft to change in place (Solid 2's store setter). The `.d.rx` marks that parameter
`draft`, and in a closure passed there its paths are written with `:=`; any other parameter's fields are not (MO-10i),
so a `.rx` value is never changed behind its writes. The draft itself is replaced by returning the new value.

```rx before
-- module: ./store.d.rx
export pure fn makeStore(init: { done: number }): [{ done: number }, (update: (state: { done: number }) => void) => void]
-- main
import { makeStore } from "./store.js"
export default component App() {
  [todos, setTodos] = makeStore({ done: 0 })
  <button onClick={() => { setTodos((d) => { d.done := d.done + 1 }) }}>{todos.done}</button>
}
```

```rx after
-- module: ./store.d.rx
export pure fn makeStore(init: { done: number }): [{ done: number }, (update: (draft state: { done: number }) => void) => void]
-- main
import { makeStore } from "./store.js"
export default component App() {
  [todos, setTodos] = makeStore({ done: 0 })
  <button onClick={() => { setTodos((d) => { d.done := d.done + 1 }) }}>{todos.done}</button>
}
```


### MUTATION_IN_PLACE

The value of a source, an equation or a prop is changed by a write, never in place (W-1a). `rows.push(x)`, `rows.sort()`
and the like change the array itself: nothing is told that it changed, so the view does not follow, and every other
reader of that array — an equation over it, the parent that passed it as a prop — now holds a changed value it did not
ask for. Solid has the same trap (a signal's array pushed to, a memo's array sorted). Write the new value; for a sorted
or reversed view, use `[...rows].sort(compare)` or `[...rows].reverse()`. The check reads the names: a list read
from a source, an equation, a prop, a provision, a row, the value a functional write is given, or a local that names
one of those. This includes render prop arguments, loop variables, array callback rows, and imported equations.
A literal bracket call such as `rows["sort"]()` has the same restriction. Selecting a value with `peek`, `??`
or a conditional can still give you the same array. A list the code made itself (`let xs = [...rows]`) is its own to change.
A JS module's constant (`export const roles` in its `.d.rx`, typed or not) is one array every importer shares, so
`roles.reverse()` in a view is refused too: it reorders it for every reader, again on every recomputation. The same
holds for what a JS function's reader answers (`people = useLoaderData(…)`, a `ref` result): it is the library's value,
cached and shared, so sort a copy (`[...people].sort(…)`).
The check follows the value, not its spelling: an item (`[roles][0]`, `[other, roles].at(-1)`), a field, a helper's or a
callback's answer (`same(roles)`, `[roles].map(y => y)[0]`), an RX function another module exports
(`export fn getRoles() => roles`: "a JS module's value that getRoles gives") are the same array. A copy anywhere on the
way (`fn copy(y) => [...y]`, `y.slice()`, a field a later spread writes over) is not.
At a call the checker follows the exact part of the argument a helper might change.
For example, `fn add(row) => row.tags.push("y")` can change `row.tags`. Calling it
with `{ tags: names }` would change `names` too. Passing `{ tags: [...names] }` protects it.
This check follows closures, actions, callbacks such as `rows.forEach(add)` and helpers
imported through packages. To update the source, write a new list with `:=`.

A shallow copy shares its elements with the original list. If each row is an array, `xs[0].push(2)` would
still change the source. To append to the first row, replace it with a new array and write the updated list.

```rx
rows := rows.map((row, i) => i === 0 ? [...row, 2] : row)
```

```rx before
export default component App() {
  source rows := [1]
  <button onClick={() => { rows.push(2) }}>{len(rows)}</button>
}
```

```rx after
export default component App() {
  source rows := [1]
  <button onClick={() => { rows := rs => [...rs, 2] }}>{len(rows)}</button>
}
```

```rx before
component Sorted(props: { items: number[] }) {
  sorted = props.items.sort()
  <p>{sorted}</p>
}
export default component App() {
  source rows := [3, 1, 2]
  <Sorted items={rows} />
}
```

```rx after
component Sorted(props: { items: number[] }) {
  sorted = [...props.items].sort()
  <p>{sorted}</p>
}
export default component App() {
  source rows := [3, 1, 2]
  <Sorted items={rows} />
}
```


### LIST_NOT_OWN

`push`, `sort`, `reverse` and the other methods that change a list in place are written on a list the function made
itself and has given to no one yet (W-1b). Anywhere else, whoever else holds the list sees it change, and no reader of a
source is told. `MUTATION_IN_PLACE` is the same mistake where the checker knows whose value it is; this one is reported
when nothing says the list is the function's own: a parameter, a list already written to a source or put in a record, a
second name for one, or a helper result that might be shared.

A helper that makes a fresh list, such as `export fn copy(xs: number[]) => [...xs]`, can
supply a working copy even when imported. Giving the copy to a helper that just reads
its length leaves it yours. Giving it to code that might save it, return it or still use
it after your next statement can end that guarantee.

```rx before
fn newest(xs: number[]) => xs.reverse()
export default component App() {
  source rows := [1, 2]
  <p>{newest([...rows])[0]}</p>
}
```

```rx after
fn newest(xs: number[]) => [...xs].reverse()
export default component App() {
  source rows := [1, 2]
  <p>{newest([...rows])[0]}</p>
}
```

| instead of | write |
| --- | --- |
| `xs.sort(f)`, `xs.reverse()` | `[...xs].sort(f)`, `[...xs].reverse()` |
| `xs.splice(…)` | `let own = [...xs]; own.splice(…)` then use `own` |
| `xs.push(x)`, `xs.unshift(x)` | `[...xs, x]`, `[x, ...xs]` |
| `xs.pop()`, `xs.shift()` for the rest | `xs.slice(0, -1)`, `xs.slice(1)` |
| several changes | a copy first: `let own = [...xs]; own.push(x); own.sort()` |
| `rows := next; next.push(x)` | change it, then write it |

You can also use `toSorted`, `toReversed` and `toSpliced` with ES2023 types and runtime support.

A list's method makes a copy only on a list. `table().filter("x")` is the answer of whatever `table`'s declaration says,
which may be a list that module keeps: write `[...table().filter("x")].sort()`. A callback's third argument is the list
itself, and so is what `await` gives for a list, so keeping either keeps the list.

A list's own callbacks run at once, so `rows.forEach(r => { kept.push(r) })` may fill a list of the same function, and a
`for` loop may too. A callback given to a JS function may run later, and may not: hand the items to the JS module that
keeps them.

A list that lives in JavaScript (a queue, a log of events) is changed by its module. Export the operation, and call it:

```js
// queue.js
const jobs = [];
export const enqueue = (job) => { jobs.push(job); };
```

```rx
-- queue.d.rx
export fn enqueue(job: Job): void
```

The rule is about lists. A method your declaration names is left alone (`queue.push(job)` on a declared `Queue`,
`animation.reverse()`), and so are a library's draft (`d.items.push(x)` in its updater) and a record you wrote with a
field of that name. If a value is no list and the checker cannot tell, give it its type: `let a: Animation = …`.

### DUPLICATE_KEY

A keyed list (`rows key id = …`, ST-4) gives each row its identity by its key: a row's own state, and its place in the
DOM, follow the key across a reorder or a new answer. Two rows with one key are one row to Solid: the second takes the
first's state, or is dropped. Rows written out in the program with the same key are refused (ST-4d); rows that come
from data are the data's to keep distinct. A development build warns when a run gives a keyed list two rows with one key
(a click that computes a key the list already has, an answer with a repeated id): the console says
`DUPLICATE_KEY (06 ST-4d): rows holds two rows with id 1 …`. A production build does not check.

```rx before
export default component App() {
  rows key id = [{ id: 1, text: "a" }, { id: 1, text: "b" }]
  <ul>{for row in rows { <li>{row.text}</li> }}</ul>
}
```

```rx after
export default component App() {
  rows key id = [{ id: 1, text: "a" }, { id: 2, text: "b" }]
  <ul>{for row in rows { <li>{row.text}</li> }}</ul>
}
```

### WRITE_IN_SETTER

An updater receives a borrowed value and returns its replacement. Move writes
and guesses into the surrounding handler. This also applies to local helpers.

```rx before
export default component App() {
  source n := 0
  source touched := false
  <button onClick={() => { n := v => { touched := true; return v + 1 } }}>{n}</button>
}
```

```rx after
export default component App() {
  source n := 0
  source touched := false
  <button onClick={() => { touched := true; n := v => v + 1 }}>{n}</button>
}
```

### ACTION_IN_SETTER

A functional write computes a replacement from the value it receives. Calling
an action halfway through that calculation makes the ordering ambiguous.
Compute the value once outside the updater and pass it to the action.

```rx before
export default component App() {
  source seq := 0
  action record(n: number) { log(n) }
  <button onClick={() => { seq := v => { let n = v + 1; record(n); return n } }}>{seq}</button>
}
```

```rx after
export default component App() {
  source seq := 0
  action record(n: number) { log(n) }
  <button onClick={() => { let n = latest seq + 1; seq := n; record(n) }}>{seq}</button>
}
```

### STALE_OWN_READ

All the writes of one run land together when the run ends, so after `count := count + 1` the run still reads the old
`count` (W-3, W-4). `latest count` includes writes held by other changes and still misses this one.
An action you call runs in the same change. Keep the value you wrote in a local and pass it to the action.

```rx before
export default component App() {
  source count := 0
  source seen := 0
  <button onClick={() => { count := count + 1; seen := count }}>{count} {seen}</button>
}
```

```rx after
export default component App() {
  source count := 0
  source seen := 0
  <button onClick={() => { let next = count + 1; count := next; seen := next }}>{count} {seen}</button>
}
```

What is computed from a source waits with it. After `items := [...items, id]`, an equation `total = items.length` still has
its old value in this run, and so does a `fn` that reads `items`. The rule does not depend on where a name comes from: an
import, a hook, a context or a prop. When the message names a component, as in "`<Twice>` calls props.set(…) and then reads
props.n in one change", the component is written that way and this application gives it one source for both. Read before
the write, or give one action that does both.

```rx before
export default component App() {
  source items: string[] := []
  source sent := 0
  total = items.length
  action add(id: string) { items := [...items, id] }
  <button onClick={() => { add("a"); sent := total }}>{total} {sent}</button>
}
```

```rx after
export default component App() {
  source items: string[] := []
  source sent := 0
  total = items.length
  action addAndSend(id: string) { let next = [...items, id]; items := next; sent := next.length }
  <button onClick={() => { addAndSend("a") }}>{total} {sent}</button>
}
```

A loop is one run too, whether it is a `for` or a `forEach`: each turn reads the same old value, so only the last row
would count. Write functionally, or work the value out first (`total := rows.reduce((sum, r) => sum + r.price, 0)`).

```rx before
export default component App() {
  source rows := [{ price: 2 }, { price: 3 }]
  source total := 0
  <button onClick={() => { rows.forEach(r => { total := total + r.price }) }}>{total}</button>
}
```

```rx after
export default component App() {
  source rows := [{ price: 2 }, { price: 3 }]
  source total := 0
  <button onClick={() => { rows.forEach(r => { total := t => t + r.price }) }}>{total}</button>
}
```

### STALE_WRITE_BACK

A write after an `await` that is computed from a read before it overwrites whatever changed the source in between
(another action, a reload). Write functionally, so the write applies to the value as it stands (W-6), or guess it with
`guess` and let the answer replace the guess (AC-3).

It makes no difference how the old value travelled: a `let` you assign again, a list you build in a loop, or a loop's
item (`for (const r of rows) { await save(r.id); rows := [r] }`). A `catch` counts too: it starts from what the locals
held when the `try` failed, so undo with a functional write, not with a copy taken before the save. A functional write
is not enough if it puts the old row back: `rows := xs => xs.map(x => x.id === r.id ? { ...r, done: true } : x)` spreads
`r` as it was, and `{ ...x, done: true }` keeps what arrived. An equation or a `fn` over the source counts as the source:
a row of `open = rows.filter(…)` is a row of `rows`. A value read again after the last `await` is fresh.

To put a text back only if the user has not typed since, name the value it replaces:
`text := t => t === "" ? sent : t`. That is accepted, because anything newer stays.

```rx before
export default component App() {
  source log := ""
  action add(x: string) {
    let before = log
    let r = await fetch(x) catch (e) => ""
    log := before + x
  }
  <button onClick={() => { add("a") }}>log: {log}</button>
}
```

```rx after
export default component App() {
  source log := ""
  action add(x: string) {
    let r = await fetch(x) catch (e) => ""
    log := v => v + x
  }
  <button onClick={() => { add("a") }}>log: {log}</button>
}
```


### LOST_UPDATE

A write whose value reads the source it writes (`likes := likes + 1`, `todos := [...todos, t]`) drops a write an action
holds to that source (AC-1h). An action holds its writes until its work ends: a write before an `await`, and every plain
write of a run that launches an action that awaits (the handler and the action are one change, AC-1). While one is held,
a read sees the committed value, so a second click, or another run, computes from the old value and overwrites the held
one. Three quick clicks on the button below show 1, not 3. Write functionally (W-6): `x := v => …` applies to the
value as it stands at the write, held writes included. In the example, `onFlush` also shows the new count at once. A
write after an action's last `await` lands when the action returns, unless the action guesses or writes something
before the `await`: then two runs that overlap land together, and `n := n + 1` at the end counts one for both.

What an awaited action writes is part of its caller's change until the caller ends. So where `go` does `await save()`,
or starts `save()` beside a guess or other work, `n := n + 1` at the end of `save` can be read too early by the next run:
write `n := v => v + 1` in `save`. The message names the caller. A count after the call, `await save(); n := n + 1`, is
fine where `save` writes and guesses nothing. It is the same when `save` comes from a hook, a context or a prop.

An action you import can count too. `notify(text)` that does `let id = last + 1; last := id` gives two overlapping runs
one id. Write `let id = latest last + 1` in it: `latest` includes the writes still on their way. Two `notify` calls in one
click still get one id, since `latest` misses the click's own write (`STALE_OWN_READ`). An id computed where the list is
written counts them all: `notices := ns => [...ns, { id: 1 + Math.max(0, ...ns.map(n => n.id)), text }]`.

Give a component what to do, not only what to set. `<Step n={n} set={set} />` that calls `props.set(props.n + 1)` loses a
write while an action holds `n`. `<Step n={n} onMore={() => { n := v => v + 1 }} />` does not.

An ordinary synchronous increment is fine when each write lands before the next run.
If changing `attempt` starts an asynchronous equation, the equation can hold the
write even in a synchronous click handler. Use `attempt := n => n + 1` so that two
increments compose. For a toggle, write `open := v => !v`. Quick Fix can convert a
simple counter, toggle or choice based only on that source and literals. If the control
must show the change before the request finishes, display `latest open`. A replacement
such as `attempt := 0` needs no previous value.

Disabling Retry throughout the pending interval can prevent a second click on
that button. It cannot protect other entry points, such as a keyboard shortcut.
The checker does not prove the timing or exclusivity of a DOM guard. A diagnostic
alone does not establish that a user could trigger an overwrite. See the
[visible retry example](async.md#showing-a-retry-in-progress).

```rx before
-- module: ./api.d.rx
export fn save(n: number): Promise<void>
-- main
import { save } from "./api.js"
export default component App() {
  source likes := 0
  action like() {
    likes := likes + 1
    try { await save(1) } catch (e) { log(e) }
  }
  <button onClick={() => { like() }}>{likes}</button>
}
```

```rx after
-- module: ./api.d.rx
export fn save(n: number): Promise<void>
-- main
import { save } from "./api.js"
export default component App() {
  source likes := 0
  action like() {
    onFlush(() => { likes := v => v + 1 })
    try { await save(1) } catch (e) { log(e) }
  }
  <button onClick={() => { like() }}>{likes}</button>
}
```

A functional write counts right, but a plain read beside it does not see it. `let n = seq + 1; seq := v => v + 1; add(n)`
reads the committed `seq`, so while the first `add` is still waiting a second click gives the same `n`. The same id is
read through an equation (`next = seq + 1`), a `fn`, a closure or `peek seq`, and the write may be in an action
(`bump()`). A guard or a log of the old value is fine: `note(seq); seq := v => v + 1; add(1)`. Read `latest seq`:

```rx before
-- module: ./api.d.rx
export fn save(n: number): Promise<void>
-- main
import { save } from "./api.js"
export default component App() {
  source seq := 0
  action add(id: number) {
    try { await save(id) } catch (e) { log(e) }
  }
  <button onClick={() => { let n = seq + 1; seq := v => v + 1; add(n) }}>{seq}</button>
}
```

```rx after
-- module: ./api.d.rx
export fn save(n: number): Promise<void>
-- main
import { save } from "./api.js"
export default component App() {
  source seq := 0
  action add(id: number) {
    try { await save(id) } catch (e) { log(e) }
  }
  <button onClick={() => { let n = latest seq + 1; onFlush(() => { seq := v => v + 1 }); add(n) }}>{seq}</button>
}
```

The same holds across modules and through the functions a run is given. Several cases launch an action that awaits:

- an imported action whose signature says `awaits`;
- an instance's field whose value says `"awaits":true`;
- an arrow that calls one of these.

Any of them holds the writes of the run that calls it. So does a write to a source a pending equation reads (an `await`
of its own, or a query's `data`) or an `await` in the view reads (`<b>{await f(id)}</b>`), or a call to a `fn` that awaits (`u = load(id)`), in this module or in a component it is fed to, imported ones included: their
signatures say `pends`. A value handed to an action that writes it (`set(n + 1)` with
`action set(v) { n := v }`) is a read-modify-write at the call. Some components and actions call a function they were
given in a run that does a read-modify-write. Their signatures say `nowait`, and an action that awaits is refused where it
is given there: `<Counter onBump={save} />`. Hand the change, not the value: `set(v => v + 1)` with `n := f` in the
action.

```rx before
export default component App() {
  source n := 0
  action set(v: number) {
    n := v
    let r = await fetch("/save") catch (e) => ""
  }
  <button onClick={() => { set(n + 1) }}>{n}</button>
}
```

```rx after
export default component App() {
  source n := 0
  action set(f: (v: number) => number) {
    onFlush(() => { n := f })
    let r = await fetch("/save") catch (e) => ""
  }
  <button onClick={() => { set(v => v + 1) }}>{n}</button>
}
```

The obligation also reaches through contexts, in any module: a reader that does a read-modify-write and calls a
context's member in the same run (`b = use bump`, `n := n + 1; b.go()`) refuses an action that awaits wherever that
member is provided, by a `provide`, by a provider component in another module (its signature says `awaits([[…]])`),
or by a prop a provider forwards into the context (`forwards`).

A JS host is never a hold itself, but it calls what it is given. A function that calls its argument now
(`runNow(save)`) launches what it is given. The callbacks one JS component or one JS call is given together may be
called in one event, so when one of them is an action that awaits, the writes of the others are held with it:

```rx before
-- module: ./ui.d.rx
export component Picker(props: { onPick: handler (v: string) => void; onCommit: handler () => void })
-- main
import { Picker } from "./ui.js"
export default component App() {
  source picks := 0
  action save() { let r = await fetch("/save") catch (e) => "" }
  <div><Picker onPick={v => { picks := picks + 1 }} onCommit={save} /><p>{picks}</p></div>
}
```

```rx after
-- module: ./ui.d.rx
export component Picker(props: { onPick: handler (v: string) => void; onCommit: handler () => void })
-- main
import { Picker } from "./ui.js"
export default component App() {
  source picks := 0
  action save() { let r = await fetch("/save") catch (e) => "" }
  <div><Picker onPick={v => { picks := v => v + 1 }} onCommit={save} /><p>{picks}</p></div>
}
```

The same loss through another source: `m := n + 1; n := 2` computes `m` from the value of `n` on screen, while this run
holds a newer one. If the work is still out at a second click, `m` is computed from the old `n` again. Read `latest n`,
or keep the new value in a local and use it for both:

```rx before
export default component App() {
  source n := 0
  source m := 0
  action go() {
    m := n + 1
    n := v => v + 1
    try { await fetch("go") } catch (e) { log(e) }
  }
  <button onClick={() => { go() }}>{n} {m}</button>
}
```

```rx after
export default component App() {
  source n := 0
  source m := 0
  action go() {
    onFlush(() => {
      m := (latest n) + 1
      n := v => v + 1
    })
    try { await fetch("go") } catch (e) { log(e) }
  }
  <button onClick={() => { go() }}>{n} {m}</button>
}
```

### PROMISE_CALLBACK

A promise callback can run after a newer request and apply the older answer (AC-1i).
Await a command in an action. For a read, separate the request from its display.

```rx
answer = await find(id) catch => null
label = answer === null ? "offline" : answer
```

This example assumes the service returns a string on success. Check `answer === null`
to enable Retry. Checking the label would also enable it on a successful reply of
`"offline"`. For a service that can return `null`, use a different failure value
or an [error boundary](async.md#2-failures-a-region-where-theyre-read).

```rx before
-- module: ./api.d.rx
export fn load(id: number): Promise<string>
-- main
import { load } from "./api.js"
export default component App() {
  source text := ""
  <button onClick={() => { load(1).then(r => { text := r }) }}>{text}</button>
}
```

```rx after
-- module: ./api.d.rx
export fn load(id: number): Promise<string>
-- main
import { load } from "./api.js"
export default component App() {
  source text := ""
  action show(id: number) { try { let r = await load(id); text := r } catch (e) { log(e) } }
  <button onClick={() => { show(1) }}>{text}</button>
}
```


### STALE_CAPTURE

After an `await`, a write into a source with a question (the server's answer) takes only what the server answered,
user input (an id, a title typed in, an index) and the answer's own value at the write (`x := rs => …`, finding rows there
by id). A row the action was given, or read from a source before the `await` or after it, is what the screen showed:
by then it may have changed (a rename accepted), be somewhere else (an earlier move declined) or carry a write another
action still holds, so the screen loses the edit or shows the row twice. Passing individual fields such as the old
title or count can lose an edit too. The checker can lose track of their origin across scalar arguments. Read those
fields from the answer at the write or re-ask. When the answer doesn't say where a row is now
(a move answers only where it went), re-ask the answers it left and joined with `refresh`.

```rx before
type Card = { id: number; title: string }
export default component App() {
  source done = await fetch("done") -> "" catch (e) => ""
  action finish(card: Card) {
    let r = await fetch("move") catch (e) => ""
    done := v => v + card.title
  }
  <button onClick={() => { finish({ id: 1, title: "a" }) }}>{done}</button>
}
```

```rx after
export default component App() {
  source done = await fetch("done") -> "" catch (e) => ""
  action finish(id: number) {
    await fetch("move") catch (e) => ""
    refresh done
  }
  <button onClick={() => { finish(1) }}>{done}</button>
}
```

### SNAPSHOT_INITIALIZER

For a value that follows an input, write an equation such as `ticks = counter`.
A source's `:=` seed is read once. Only use `peek(…)` for an intentional
one-time snapshot such as the initial contents of an editable draft (E-4).
A proven constant needs no snapshot marker. A helper call can still read a changing input, even
when the input is private to its module. Use `total = quote(5)` to follow a price change, or
`source first := peek(quote(5))` for the original quote.

```rx before
export default component App() {
  source form := { email: "a@x" }
  source email := form.email
  <p>{email}</p>
}
```

```rx after
export default component App() {
  source form := { email: "a@x" }
  source email := peek(form.email)
  <p>{email}</p>
}
```

### INVALID_ARGUMENT_SPREAD

A spread supplies values to a named native function's final rest parameter (E-9).
Write each fixed argument first, including `undefined` for any skipped optional
argument. This keeps `ref` arguments and callback positions unambiguous.
The numeric built-ins `Math.min` and `Math.max` also take spreads. Actions take their arguments individually.

```rx before
fn join(prefix: string, ...parts: string[]) => prefix + parts.join("/")
export default component App() {
  parts = ["one", "two"]
  <p>{join(...parts)}</p>
}
```

```rx after
fn join(prefix: string, ...parts: string[]) => prefix + parts.join("/")
export default component App() {
  parts = ["one", "two"]
  <p>{join("/", ...parts)}</p>
}
```

### SNAPSHOT_ARGUMENT

A [factory](language.md#reusable-state) reads its value parameters once. For a calculation, return the
expression directly. For example, `fn total(n) => n * 2` computes a number and `fn total(n) { v = n * 2; v }`
publishes an equation. For an instance with a changing input, declare the parameter `ref` to pass
the reactive value itself, or pass `peek(…)` to say a snapshot is meant (E-10). A field of a `for` row (`counter(r.x)`)
counts: the row never changes, its fields do. Pass the row, or `peek r.x`; a seed, `source draft := r.x`, is a snapshot
by rule and needs neither.

```rx before
export default component App() {
  fn watch(v) {
    effect (v) { log(v) }
    v
  }
  source n := 1
  w = watch(n)
  <p>{w}</p>
}
```

```rx after
export default component App() {
  fn watch(ref v) {
    effect (v) { log(v) }
    v
  }
  source n := 1
  w = watch(n)
  <p>{w}</p>
}
```

An equation that never changes is no snapshot: one that awaits nothing and reads only pure JS imports, components,
error classes and such equations (a validation schema built at module level, passed to `createForm({ schema })`).

### SNAPSHOT_KEPT

`peek e` reads `e` once. Where the expression around it is kept and read again (an equation, a provision, what a view
shows, a component's argument) and nothing else in it changes, the `peek` freezes it: if `e` is written, refreshed or
loads, every reader keeps the first value (E-5a). Drop `peek` to read it live, or, when a frozen copy is what you want,
name it: `source saved := peek e`. A `peek` next to something that does change (`n * 2 + peek n`) is a sample, read again
each time the expression recomputes, and is accepted.

A name that never changes can still be read through to something that does: a field of a `for` row whose list is
written (`peek r.x`: the row survives a write to its field, or a keyed reconcile) and a field of the instance a JS
primitive made (`peek size.width`). Both are refused the same way; the row or the instance itself (`peek r`) is
constant, and fine.

```rx before
export default component App() {
  source n := 1
  shown = peek n
  <p>{shown}</p>
  <button onClick={() => { n := n + 1 }}>+</button>
}
```

```rx after
export default component App() {
  source n := 1
  <p>{n}</p>
  <button onClick={() => { n := n + 1 }}>+</button>
}
```

A module is checked alone by default, so a `peek` of a prop (`peek props.value`) or of a provision (`peek use theme`)
counts as changing: that module cannot see who applies the component or who provides. `rxc check --whole-program` (and
`ref/check.ts --whole-program`) checks the loaded modules as the whole program and accepts such a `peek` when no
application or provision passes anything that changes. It assumes JS applies only the entry's exported components, the
components passed to it as values, and the exported components of a module a JS file imports with `?rx-lib` (name it
with `--host m.rx`; the Vite plugin's `rx({ wholeProgram: true })` finds them itself, in the project's JS and TS modules
and `.vue`, `.svelte`, `.astro` and `.mdx` files, resolving each import with Vite's
own resolver where `@solidjs/vite-plugin` hands it one (`context.resolve`), else through tsconfig.json's `paths` and the
aliases you give it as `rx({ wholeProgram: true, alias })`, the same object as Vite's `resolve.alias`; an import it
cannot resolve is reported as a warning). Anything else a TSX file applies is outside what
it sees.

### DUPLICATE_DECLARATION

A name is declared once in a block (E-7). Rename one.

An imported name counts too (MO-1f): a module binds it once. Importing
`label` from two modules, importing it twice, or declaring a `label` (or a
`type label`) beside the import is refused, because the compiled module
would declare `label` twice and fail to load. Alias one import:
`import { label as bLabel } from "./b.rx"`.

```rx before
export default component App() {
  source x := 1
  x = 2
  <p>{x}</p>
}
```

```rx after
export default component App() {
  source x := 1
  y = 2
  <p>{x} {y}</p>
}
```

### CYCLE

Equations that read each other in one instant have no value (C-1). Break the loop with `pre`, the value before the
last change (C-2), or make one side a source written by an event.

```rx before
export default component App() {
  source s := 0
  a = b + 1
  b = a + 1
  <p>{a}</p>
}
```

```rx after
export default component App() {
  source s := 0
  a = s + 1
  b = a + 1
  <p>{b}</p>
}
```

### PRE_OF_NON_REACTIVE

`pre x` is `x`'s value before its last change, so `x` has to be reactive: a source or an equation (C-2).

```rx before
export default component App() {
  fn f(x) => x
  y = pre f
  <p>{y}</p>
}
```

```rx after
export default component App() {
  source n := 1
  y = pre n -> 0
  <p>{y}</p>
}
```

### EFFECT_WRITES_OWN_SOURCE

An effect that writes what it reads runs again from its own write: a loop across instants (C-3). Derive the value as an
equation, as a source with a question (ST-5), or write it from the event that changes the inputs. The same holds for
the effect's cleanup, which runs each time the inputs change, and for an `onSettled` or `onFlush` callback it
registers. To reset a value when the component goes, use an effect that does not read it:
`effect () { return () => { … } }`.

A clamp is the same loop, even though it stops after one more run: `effect (n) { if ($0 > 10) { n := 10 } }`, and
`onSettled(() => { if (n > 10) { n := 10 } })` inside it, write what the effect reads. Clamp where `n` is written,
`n := v => v + 1 > 10 ? 10 : v + 1`, or keep `n` as it is and show `shown = n > 10 ? 10 : n`. For a callback the
error is reported on the callback, not on the source.

The write may be in a callback the apply hands to an action that calls it (`invoke(bump)` with `action invoke(f) { f() }`,
or `[bump].forEach(f => { f() })`), wherever that action (or `fn`) is declared: an imported action's or fn's signature says which
arguments it calls (`invokes([0])`), and so does an exported closure's value (`export apply = (f) => f()`). This holds
however deeply the callback is nested in closures, records and lists, or handed along a chain of helpers. An action
that only stores its callback, or hands it to a host as a `handler`, does not run it in the apply.

Only the part of an argument that is called counts. With `action reach(o) { o.k() }` (signature `invokes([[0,["k"]]])`),
`reach({ k: bump, j: show })` is the error and `reach({ k: show, j: bump })` is not. A part chosen at run time
(`o[key]()`) counts as every field. A function a helper answers counts once it is called: with `fn defer(f) => () =>
f()`, `defer(bump)()` and `let d = defer(bump); d()` are the error, and `defer(bump)` alone, or called from a handler, is
not. One case is taken conservatively: a function handed to another callback (`action hof(f, g) { f(g) }`, or
`action each(f) { f(bump) }`) counts as called, with whatever it answers, because what `f` does with it is not known:
`hof(later, bump)` is refused even when `later` only keeps `bump`. To avoid it, make the inner call where it is written
(`later(bump)`).

A function held by a source counts too. In `effect (count, f) { $1() }`, `$1` is whatever `f` may hold: its first value
and every value written to it (`f := { k: bump }`, or what an updater `f := () => bump` answers), so a button that
writes `f` a function that writes `count` makes the effect the error. What an action returns counts the same way as
what a `fn` answers: with `action pick(o) { return o.k }`, `pick({ k: bump })()` is the error, also through a name or an
`await`. When a source may hold a function given from elsewhere (an exported action stores its `any` parameter there),
the checker cannot say what calling it writes, and the error names that: "calls a function the checker cannot follow".
The same goes for a parameter declared with a type that may hold a function: none, `any`, a function type, or a local
`type` or `interface` with a function or method in it. A parameter declared as data (`h: number`, or a local `type T =
{ id: string }`) is not, and neither is a source declared as data, unless the module gives one a value that holds a
function: TypeScript lets a record with an extra field, or an `any`, through. A type parameter or a type
imported from another module is read as data there, so the checker does not see a function passed through one. To fix it, keep the call out of the effect (call it from the event that changes what the effect reads), or
store data and decide in the module what to call. A callback's parameter given by a
list method counts as everything the list holds (`[{ k: show, j: bump }].forEach(r => { f := { k: r.k } })` is refused
although only `show` is stored): store the function itself, not a part taken from the parameter.

```rx before
export default component App() {
  source n := 0
  effect (n) { n := n + 1 }
  <p>{n}</p>
}
```

```rx after
export default component App() {
  source n := 0
  shown = n + 1
  <p>{shown}</p>
}
```

### AWAIT_IN_EFFECT

Effects must return cleanup immediately. An action always returns a promise. For subscriptions,
return the unsubscribe function directly with `effect () { return listen(receive) }`.
See [the complete example](app.md#listen-until-unmount).

An effect's apply block runs to its end in one go and does not suspend (EF-3a). An `await` there would not be waited
for, and when the input changes twice the two runs' answers could land in either order, the older one last. Ask in an
equation (`text = await load(id)`), which is asked again when `id` changes and drops a stale answer, or launch an action
from the block, where a later run's answer wins.

```rx before
-- module: ./api.d.rx
export fn load(id: number): Promise<string>
-- main
import { load } from "./api.js"
export default component App() {
  source id := 1
  source text := ""
  effect (id) { try { let r = await load($0); text := r } catch (e) { log(e) } }
  <button onClick={() => { id := v => v + 1 }}>{text}</button>
}
```

```rx after
-- module: ./api.d.rx
export fn load(id: number): Promise<string>
-- main
import { load } from "./api.js"
export default component App() {
  source id := 1
  source text := ""
  action show(n: number) { try { let r = await load(n); text := r } catch (e) { log(e) } }
  effect (id) { show($0) }
  <button onClick={() => { id := v => v + 1 }}>{text}</button>
}
```

### EFFECT_RELAY_TEAR

State computed from other state is an equation, not a source an effect keeps in step (C-3a). An effect's block that
writes a source declared beside it, with a value computed from reactive values, is refused. Where the block reads what
the effect does not name, the source is computed once and never again; where it reads what the effect fired for, the
source is one frame late (the screen shows the new input beside the old total), and the server, which runs no effect,
never computes it.

```rx before
export default component App() {
  source qty := 1
  source price := 5
  source total := 0
  effect () { total := qty * price }
  <p>{qty} × {price} = {total}</p>
}
```

```rx before
export default component App() {
  source qty := 1
  source history: number[] := []
  effect (qty) { history := [...history, $0] }
  <p>{history.join(", ")}</p>
}
```

Write the equation. A value that is also written by hand is a source with a question (`source draft = props.initial`,
ST-5); one that builds on its last value reads `pre`; a history of what the user did is written by the click.

```rx after
export default component App() {
  source qty := 1
  source price := 5
  total = qty * price
  history: number[] = [...(pre history -> []), qty]
  <p>{qty} × {price} = {total} ({history.join(", ")})</p>
}
```

An effect still writes what is not derived: a constant (`if ($0 > 10) { warned := true }`), the source's own value
(`visits := visits + 1`), what a JS call answers (`width := measure($0)`), a reading you say is taken once
(`saved := peek(draft)`), anything from a listener or a timer it sets up, and state an outer block declares (a
component that registers with its parent's list).

### SNAPSHOT_IN_EFFECT

An effect runs when one of its inputs changes. With no inputs it runs only once. Here the title
shows the initial total and stays there even when the user adds another item. The apply block
reads `total` without naming it, so this is an error (EF-1b; it was advice until 2026-12-13).

```rx before
-- module: ./page.d.rx
export fn setTitle(title: string): void
-- main
import { setTitle } from "./page.js"
export default component Cart() {
  source qty := 1
  total = qty * 5
  effect () { setTitle(`cart: ${total}`) }
  <button onClick={() => { qty := qty + 1 }}>add item</button>
}
```

To keep the title current, list `total` as an input and use its supplied value, `$0`.

```rx after
-- module: ./page.d.rx
export fn setTitle(title: string): void
-- main
import { setTitle } from "./page.js"
export default component Cart() {
  source qty := 1
  total = qty * 5
  effect (total) { setTitle(`cart: ${$0}`) }
  <button onClick={() => { qty := qty + 1 }}>add item</button>
}
```

If you want the initial value only, use `peek(total)` inside the effect with no inputs.

```rx after
-- module: ./page.d.rx
export fn setTitle(title: string): void
-- main
import { setTitle } from "./page.js"
export default component Cart() {
  source qty := 1
  total = qty * 5
  effect () { setTitle(`initial cart: ${peek(total)}`) }
  <button onClick={() => { qty := qty + 1 }}>add item</button>
}
```

The check also follows reads in local initializers and loop inputs. Watching a user's ID
does not tell the effect when their name changes. In this example, renaming a user leaves
the page title stale.

```rx before
-- module: ./page.d.rx
export fn setTitle(title: string): void
-- main
import { setTitle } from "./page.js"
export component Profile(props: { user: { id: number; name: string } }) {
  effect (props.user.id) {
    let title = props.user.name
    setTitle(title)
  }
  <p>{props.user.name}</p>
}
```

Watch the name directly. If a change of ID also matters, keep both inputs and read the
name as `$1`.

```rx after
-- module: ./page.d.rx
export fn setTitle(title: string): void
-- main
import { setTitle } from "./page.js"
export component Profile(props: { user: { id: number; name: string } }) {
  effect (props.user.name) { setTitle($0) }
  <p>{props.user.name}</p>
}
```

What is not a read. Calling a function is not depending on it, so the block may call a
callback prop (`props.onPick($0)`, a prop declared with a function type or named `on…`), a
method of something a call made (`state.watch($0)`, `ctx.registerLabel($0)`) or an action,
and may hand such a function on (`subscribe($0, props.onChange)`). A closure the block
creates reads when it is called, so a cleanup (`return () => { … }`) or a listener reads the
values as they are then. The source a write writes may be read in its own value
(`visits := visits + 1`): it can never be an input (C-3). The instance a primitive made,
passed whole, is made once and never changes (E-10). What is a read: a built-in method of
data reads its receiver (`selected.includes(x)` reads `selected`), any method called on a
source reads the source (the program may have put another object there), a list's iteration
method runs its closure now (`xs.some(x => ids.has(x))` reads `ids`), and a functional
write's closure runs at the write (`total := t => t + step` reads `step`).

```rx before
-- module: ./ui.d.rx
export fn focus(id: string): void
-- main
import { focus } from "./ui.js"
export component List(props: { active: string; ids: string[]; onShown: (id: string) => void }) {
  effect (props.active) {
    if (props.ids.includes($0)) { focus($0) }
    props.onShown($0)
  }
  <p>{props.active}</p>
}
```

When the read is meant to be taken once — the list as it is when the active item changes —
say so with `peek`. The callback needs nothing.

```rx after
-- module: ./ui.d.rx
export fn focus(id: string): void
-- main
import { focus } from "./ui.js"
export component List(props: { active: string; ids: string[]; onShown: (id: string) => void }) {
  effect (props.active) {
    if (peek(props.ids).includes($0)) { focus($0) }
    props.onShown($0)
  }
  <p>{props.active}</p>
}
```

**Migrating.** Code written while this was advice keeps its behavior when each reported read is
wrapped in `peek(…)`: the apply block did not track it before either. Add the value as an input
instead only where the block should run again when it changes — that changes when it runs.

## Actions, guesses and holds

### HELD_WRITE

A handler that writes and awaits is an action (AC-1b), and an action's writes land when its body ends (AC-1). So a
write before the `await` does not show while the work runs. Say which you meant: `guess x := …` for state that
shows while the work runs (on a source with a question, ST-5c); `onFlush(() => { x := … })` for a reset that lands now
(EF-8); a declared `action` to hold it on purpose; or write it after the `await`. `async.md` ("What lands together, and
what waits") is the long form.

```rx before
export default component App() {
  source status := ""
  <button onClick={() => {
    status := "saving"
    let r = await fetch("save") catch (e) => e.message
    status := r
  }}>status: {status}</button>
}
```

```rx after
export default component App() {
  source status := ""
  <button onClick={() => {
    onFlush(() => { status := "saving" })
    let r = await fetch("save") catch (e) => e.message
    status := r
  }}>status: {status}</button>
}
```

### PENDING_ACTION

The program compiles. A declared action is a fixed function value. Calling it leaves that value unchanged.
To show progress, mark the source it affects and probe that source.

```rx advice
export default component App() {
  source status := "idle"
  action submit() {
    affects status
    try { await fetch("save"); status := "saved" } catch { status := "failed" }
  }
  <button onClick={submit} disabled={pending? submit}>{status}</button>
}
```

```rx after
export default component App() {
  source status := "idle"
  action submit() {
    affects status
    try { await fetch("save"); status := "saved" } catch { status := "failed" }
  }
  <button onClick={submit} disabled={pending? status}>{status}</button>
}
```

### KEPT_IDENTITY

Advice: the program compiles. A record that a run reads after an `await`, in an inline action or in a closure that runs
later is a copy taken when the run took it (SC-2d). It is never the same object as the one in the list, edited since or
not, so `r != row` is true for every row and `rows.indexOf(row)` is -1. Compare ids to identify a row.
To clear only the edit that was submitted, [compare revisions in an updater](async.md#clearing-a-draft-after-a-successful-submit).
`rx-tsc` prints this warning without failing the build.

Comparing an id, a string, a number or `null` is fine and gets no advice. So is a comparison with a row read from the same
kept list.

```rx advice
export default component App() {
  source rows := [{ id: 1, name: "Ann" }, { id: 2, name: "Bo" }]
  action drop(row: { id: number; name: string }) {
    try { await fetch("drop:" + row.id) } catch (e) { return }
    rows := rs => rs.filter(r => r != row)
  }
  <ul>{for r in rows { <li>{r.name}<button onClick={() => { drop(r) }}>x</button></li> }}</ul>
}
```

```rx after
export default component App() {
  source rows := [{ id: 1, name: "Ann" }, { id: 2, name: "Bo" }]
  action drop(row: { id: number; name: string }) {
    try { await fetch("drop:" + row.id) } catch (e) { return }
    rows := rs => rs.filter(r => r.id != row.id)
  }
  <ul>{for r in rows { <li>{r.name}<button onClick={() => { drop(r) }}>x</button></li> }}</ul>
}
```

### COUPLED_WRITES

A single equation or provision that reads two independent sources can
make a quick change wait for a slow one. This advice leaves the program
valid. Keep a joint result when the two must change together. Otherwise
remove the unused equation or split the contexts.

```rx advice
context menu: { open: boolean; disabled: boolean }
component Popup() { <p>{(use menu).open ? "yes" : "no"}</p> }
component Menu(props: { disabled: boolean }) {
  source open := false
  provide menu = { open: open, disabled: props.disabled }
  <button onClick={() => { open := !open }}>toggle</button>
  <Popup />
}
export default component App() {
  source step := 1
  result = await fetch(str(step)) -> "" catch (e) => ""
  action next() { step := 2 }
  <button onClick={() => { next() }}>go</button>
  <Menu disabled={step == 2} />
}
```

```rx after
context visible: boolean
context disabled: boolean
component Popup() { <p>{(use visible) ? "yes" : "no"}</p> }
component Menu(props: { disabled: boolean }) {
  source open := false
  provide visible = open
  provide disabled = props.disabled
  <button onClick={() => { open := !open }}>toggle</button>
  <Popup />
}
export default component App() {
  source step := 1
  result = await fetch(str(step)) -> "" catch (e) => ""
  action next() { step := 2 }
  <button onClick={() => { next() }}>go</button>
  <Menu disabled={step == 2} />
}
```

### HELD_TRANSIENT_READ

The view shows a value that never changes there. An action sets it, waits, and puts it back before it ends, and what an
action writes shows only when it ends (AC-1, AC-1p). The button below never disables, and a second click saves twice.

Write `guess busy := true`: it shows at once and leaves by itself when the action ends, so nothing puts it back. To show
that a server's answer is on its way, `pending? x` needs no source at all. If the value is only a lock that a handler
reads, `latest busy` sees it, in the handler and in the view.

```rx before
export default component App() {
  source busy := false
  action save() {
    try {
      busy := true
      await fetch("save")
    } catch (e) {
      log(e.message)
    } finally {
      busy := false
    }
  }
  <button disabled={busy} onClick={() => { save() }}>{busy ? "saving" : "save"}</button>
}
```

```rx after
export default component App() {
  source busy := false
  action save() {
    try {
      guess busy := true
      await fetch("save")
    } catch (e) {
      log(e.message)
    }
  }
  <button disabled={busy} onClick={() => { save() }}>{busy ? "saving" : "save"}</button>
}
```

### WRITE_BEFORE_AWAIT

Advice: the program compiles. A declared `action` holds its writes until it ends (AC-1), so a plain write that comes
before its `await` shows when the server answers, not at once (AC-1c). That is what you want for a value that goes with
the answer, such as a page number. It is rarely what you want for a message, a menu or an input, and if the server never
answers, the write never shows. Say which you meant:

- to show it now and keep it, `onFlush(() => { x := … })`;
- to show it now while the work runs, add `guess x := …` beside it. The plain write is what stays when the work ends;
  without it the guess is taken back;
- to have it wait with the answer, write it after the `await`.

The wait can start elsewhere: in an inline `action { … }` beside the write, or in an action the parent gave as a prop
(`open := false; props.onSave()`). The write can be elsewhere too: `props.onClose()` before an `await` holds what the
parent writes in it, and `onFlush(() => { props.onClose() })` lets it show now.

The advice looks at what the action waits for, through the actions and functions it calls. A write before a call that
waits for nothing gets none, and neither does a source the action also guesses. If the wait is meant and the write must
stay where it is, leave it: advice never fails a build. A source every view reads with `latest` gets none, since that
shows the held value.

```rx advice
export default component App() {
  source error := ""
  source saved := 0
  action save() {
    error := ""
    try {
      let n = await fetch("save")
      saved := v => v + n
    } catch (e) {
      error := e.message
    }
  }
  <button onClick={() => { save() }}>{saved} {error}</button>
}
```

```rx after
export default component App() {
  source error := ""
  source saved := 0
  action save() {
    error := ""
    guess error := ""
    try {
      let n = await fetch("save")
      saved := v => v + n
    } catch (e) {
      error := e.message
    }
  }
  <button onClick={() => { save() }}>{saved} {error}</button>
}
```

### STARTED_TOGETHER

Advice: the program compiles. One run (a handler, an apply block, an action) starts two actions that await, or one of
them again on each turn of a loop. They are one change (AC-1n), so what the first one writes after its `await` shows only
when the last one has ended. If one request never answers, the others never show. For a move that must appear as one change,
keep the calls in one action or use `await Promise.all([take(), put()])` and handle failures together.

For independent reads, give each equation its own `loading` and `errored` regions. For independent actions,
capture arguments first, then schedule each call separately. For example, `let t = text; onFlush(() => { send(t) })`
keeps the original text even if the handler clears the input. The starting action's `pending?` can clear before
these calls finish.

The advice covers calls the checker can pair in one run. Calls from separate components can also finish together
without triggering it. The checker skips calls that may write or guess the same value before waiting. Two
rows count as the same one unless the calls name them by two constants, or by the item of the loop. `WRITE_BEFORE_AWAIT` does not cover guesses.

```rx advice
export default component App() {
  source mail := ""
  source news := ""
  action askMail() { try { let r = await fetch("mail"); mail := r } catch (e) { mail := e.message } }
  action askNews() { try { let r = await fetch("news"); news := r } catch (e) { news := e.message } }
  <button onClick={() => { askMail(); askNews() }}>{mail} {news}</button>
}
```

```rx after
export default component App() {
  source mail := ""
  source news := ""
  action askMail() { try { let r = await fetch("mail"); mail := r } catch (e) { mail := e.message } }
  action askNews() { try { let r = await fetch("news"); news := r } catch (e) { news := e.message } }
  <button onClick={() => { onFlush(() => { askMail() }); onFlush(() => { askNews() }) }}>{mail} {news}</button>
}
```

### CATCH_WITHOUT_AWAIT

Advice: the program compiles. A `try` calls a JavaScript function that answers a promise, and nothing in it waits (AC-7).
What follows the call runs before the work is done, and a refusal never reaches the `catch`. Write `await`, or move the
call out of the `try` if nothing depends on it. The checker stays silent when another statement of the `try` calls
something, since the `catch` may be for that. A function declared `rejects(…)` is `REJECTION_DROPPED` instead.

```rx advice
-- module: ./api.d.rx
export fn save(name: string): Promise<void>
-- main
import { save } from "./api.js"
export default component App() {
  source note := ""
  action submit() { try { save("a"); note := "saved" } catch (e) { note := e.message } }
  <button onClick={submit}>{note}</button>
}
```

```rx after
-- module: ./api.d.rx
export fn save(name: string): Promise<void>
-- main
import { save } from "./api.js"
export default component App() {
  source note := ""
  action submit() { try { await save("a"); note := "saved" } catch (e) { note := e.message } }
  <button onClick={submit}>{note}</button>
}
```

### GUESS_WITHOUT_REFRESH

Advice: the program compiles. An action guesses a server's answer, waits for its work, and nothing asks for the answer
again (AC-3, AC-4). The guess leaves with the action, so the page goes back to the old answer even if the server took the
change. Write `refresh x` after the `try`: accepted or refused, the page ends on what the server says.

The checker speaks only when it can read everything that might ask again. It stays silent when the action calls another
action or a callback, writes the source itself, or moves what the question reads, and when anything but a click starts it.

```rx advice
-- module: ./api.d.rx
export type Task = { id: number; title: string }
export fn rename(id: number, title: string): Promise<void>
export pure fn fetchTask(id: number): Promise<Task>
-- main
import { rename } from "./api.js"
import pure { fetchTask } from "./api.js"
export default component App() {
  source failure := ""
  task = await fetchTask(1)
  action save() {
    guess task.title := "new"
    try { await rename(1, "new") } catch (e) { failure := e.message }
  }
  {errored fallback(e) { <p>{e.message}</p> } { <button onClick={save}>{task.title}</button> }}
  <p>{failure}</p>
}
```

```rx after
-- module: ./api.d.rx
export type Task = { id: number; title: string }
export fn rename(id: number, title: string): Promise<void>
export pure fn fetchTask(id: number): Promise<Task>
-- main
import { rename } from "./api.js"
import pure { fetchTask } from "./api.js"
export default component App() {
  source failure := ""
  task = await fetchTask(1)
  action save() {
    guess task.title := "new"
    try { await rename(1, "new") } catch (e) { failure := e.message }
    refresh task
  }
  {errored fallback(e) { <p>{e.message}</p> } { <button onClick={save}>{task.title}</button> }}
  <p>{failure}</p>
}
```

### REFRESH_TOO_EARLY

Advice: the program compiles. A run asks a question again before the work that changes its answer is done (AC-4). In
`add("tea"); refresh titles` nothing waits for `add`, so the server may answer `titles` before it has the new one. In
`refresh titles; await add("tea")` it always does. The page then keeps the old answer, and nobody asks again.

Wait for the work, then refresh. After the `try` it runs accepted or refused. The work may be an imported function, a
server function, or an action of this module, another file or a hook. A later `refresh` of the same name in the run
silences the advice.

```rx advice
-- module: ./api.d.rx
export fn add(title: string): Promise<void>
export pure fn fetchTitles(): Promise<string[]>
-- main
import { add } from "./api.js"
import pure { fetchTitles } from "./api.js"
export default component App() {
  source failure := ""
  titles = await fetchTitles()
  action save() {
    try { await add("tea"); add("milk"); refresh titles } catch (e) { failure := e.message }
  }
  {errored fallback(e) { <p>{e.message}</p> } { <ul>{for t in titles { <li>{t}</li> }}</ul> }}
  <button onClick={save}>add {failure}</button>
}
```

```rx after
-- module: ./api.d.rx
export fn add(title: string): Promise<void>
export pure fn fetchTitles(): Promise<string[]>
-- main
import { add } from "./api.js"
import pure { fetchTitles } from "./api.js"
export default component App() {
  source failure := ""
  titles = await fetchTitles()
  action save() {
    try { await add("tea"); await add("milk") } catch (e) { failure := e.message }
    refresh titles
  }
  {errored fallback(e) { <p>{e.message}</p> } { <ul>{for t in titles { <li>{t}</li> }}</ul> }}
  <button onClick={save}>add {failure}</button>
}
```

### STALE_AFTER_UPDATE

Advice: the program compiles. A `.d.rx` says what a command changes, `export fn add(…): Promise<void> updates(fetchTitles)`,
and this action or handler calls `add` without asking `fetchTitles` again (AC-4b). The answers on the page stay as they
were. `refresh fetchTitles` asks again every answer that called it, in any file, so it can stand right after the command.

`refresh titles`, a write of the answer (`titles := await add("tea")`) or a write of what its question reads is as good.
An action that does one of these counts too, from any file, hook or record. An action of a context may do it, so a run
that calls one is left alone.

A component may get the command as a prop, `<Save save={add} />`, or call it and then `props.onDone()`. The advice is then
where the component is used, unless the component asks again itself. Give it a function that does,
`<Save save={add} onDone={() => { refresh fetchTitles }} />`.

It passes through functions, in any file. When `add` is a `server fn` whose body calls the database's `add`, and `titles`
comes from a `server fn` that reads `fetchTitles`, the page is told to `refresh` that one.

```rx advice
-- module: ./api.d.rx
export fn add(title: string): Promise<void> updates(fetchTitles)
export pure fn fetchTitles(): Promise<string[]>
-- main
import { add } from "./api.js"
import pure { fetchTitles } from "./api.js"
export default component App() {
  source failure := ""
  titles = await fetchTitles()
  action save() {
    try { await add("tea") } catch (e) { failure := e.message }
  }
  {errored fallback(e) { <p>{e.message}</p> } { <ul>{for t in titles { <li>{t}</li> }}</ul> }}
  <button onClick={save}>add {failure}</button>
}
```

```rx after
-- module: ./api.d.rx
export fn add(title: string): Promise<void> updates(fetchTitles)
export pure fn fetchTitles(): Promise<string[]>
-- main
import { add } from "./api.js"
import pure { fetchTitles } from "./api.js"
export default component App() {
  source failure := ""
  titles = await fetchTitles()
  action save() {
    try { await add("tea") } catch (e) { failure := e.message }
    refresh fetchTitles
  }
  {errored fallback(e) { <p>{e.message}</p> } { <ul>{for t in titles { <li>{t}</li> }}</ul> }}
  <button onClick={save}>add {failure}</button>
}
```

### AWAIT_IN_EXPRESSION

In imperative code a run suspends only at a statement (AC-1). Bind the answer first, `let v = await e`, then use `v`. An
answer that goes into a source as it is needs no name: `x := await e`.

```rx before
export default component App() {
  source status := ""
  action place() {
    try { status := `got ${await fetch("checkout")}` } catch {}
  }
  <button onClick={() => { place() }}>{status}</button>
}
```

```rx after
export default component App() {
  source status := ""
  action place() {
    try {
      let r = await fetch("checkout")
      status := `got ${r}`
    } catch {}
  }
  <button onClick={() => { place() }}>{status}</button>
}
```


### ASYNC_WATERFALL

When two independent reads run in sequence, the second waits for the first to finish. The compiler
offers advice if both calls are known to be pure and the second can start without the first answer.
The program still compiles.

```rx advice
-- module: ./api.d.rx
export pure fn read(path: string): Promise<string>
-- main
import { read } from "./api.js"
export default component App() {
  source shown := ""
  action load() {
    try {
      let user = await read("user")
      let news = await read("news")
      shown := user + news
    } catch { shown := "failed" }
  }
  <button onClick={() => { load() }}>{shown}</button>
}
```

Use `await Promise.all([…])` to start both reads on the same click and handle failures together.
If the reads should start when the component mounts, each can instead be an equation.

```rx after
-- module: ./api.d.rx
export pure fn read(path: string): Promise<string>
-- main
import { read } from "./api.js"
export default component App() {
  source shown := ""
  action load() {
    try {
      let [user, news] = await Promise.all([read("user"), read("news")])
      shown := user + news
    } catch { shown := "failed" }
  }
  <button onClick={() => { load() }}>{shown}</button>
}
```

Keep the sequence when the second read needs the first answer, as in `await fetchTeam(user.team)`.
The compiler also leaves ordered commands alone because one may depend on the effects of the other.

### GUESS_WITHOUT_WORK

A handler with a `guess` automatically becomes an action. The guess is temporary and ends when its hold
commits. If the handler only makes a guess, the user may never see the change. The editor offers advice
and the program still compiles.

```rx advice
export default component App() {
  source liked := false
  <button onClick={() => { guess liked := true }}>like</button>
}
```

Use a plain write for a lasting local change. For a remote change, start the work in the handler or call
the action that saves it. An action launched by the handler can keep the guess on screen while it runs.

```rx after
export default component App() {
  source liked := false
  <button onClick={() => { liked := true }}>like</button>
}
```

### GUESS_AFTER_AWAIT

An optimistic edit made after a request finishes cannot show progress during that request. The compiler
offers advice when a simple guess immediately follows an awaited call whose answer was discarded.

```rx advice
export default component App() {
  source saving := false
  action save() {
    try {
      await fetch("save")
      guess saving := true
    } catch {}
  }
  <button onClick={() => { save() }}>{saving ? "saving" : "save"}</button>
}
```

Move the guess before the request if it should be visible during the wait. An edit that uses the server's
answer belongs after the await.

```rx after
export default component App() {
  source saving := false
  action save() {
    guess saving := true
    try { await fetch("save") } catch {}
  }
  <button onClick={() => { save() }}>{saving ? "saving" : "save"}</button>
}
```

### GUESS_OUTSIDE_HOLD

A guess lives in an action's hold until the server answers it (AC-3). An effect's apply block is never an action, so
declare one and call it from the block.

```rx before
export default component App() {
  source draft := "a"
  source saved = "a"
  effect (draft) { guess saved := $0 }
  <p>{saved}</p>
}
```

```rx after
export default component App() {
  source draft := "a"
  source saved = "a"
  action save(v: string) {
    guess saved := v
    await fetch("save:" + v) catch (e) => null
  }
  effect (draft) { save($0) }
  <p>{saved}</p>
}
```

### GUESS_ON_DEFERRED

A `deferred` equation is a lagging copy of another value (V-16), so nothing would confirm a guess on it. Guess the
value it lags.

```rx before
export default component App() {
  source name := "Ann"
  shown = name
  deferred later = shown
  action fix() { guess later := "Zed"; await fetch("x") catch (e) => null }
  <button onClick={() => { fix() }}>{later}</button>
}
```

```rx after
export default component App() {
  source name := "Ann"
  shown = name
  deferred later = shown
  action fix() { guess shown := "Zed"; await fetch("x") catch (e) => null }
  <button onClick={() => { fix() }}>{later}</button>
}
```

### INVALID_REFRESH_TARGET

`refresh x` re-asks `x`'s question (AC-4), so `x` is an equation that awaits or a source declared with `=`. A source
seeded with `:=` has nothing to re-ask: write it instead. An equation that only reads another (`detail = fetched`) gives
the same value again: refresh the one whose own expression awaits.

`refresh f` takes a function too, when it answers later: every answer on the page that called it is asked again. A command
(`save`, an action) is called, not refreshed, and a function that answers at once has nothing to ask.

```rx before
export default component App() {
  source base := 1
  <button onClick={() => { refresh base }}>{base}</button>
}
```

```rx after
export default component App() {
  source id := 1
  base = await fetch("b:" + id) catch (e) => 0
  <button onClick={() => { refresh base }}>{base}</button>
}
```

### INVALID_AFFECTS_TARGET

`affects x` makes `pending? x` true until the action commits (AC-5), so `x` is a source or an equation of this
program, not a parameter or a plain value.

```rx before
export default component App() {
  action go(n) { affects n }
  <p>x</p>
}
```

```rx after
export default component App() {
  source total := 0
  action go(n: number) {
    affects total
    let r = await fetch("add:" + n) catch (e) => 0
    total := r
  }
  <button onClick={() => { go(1) }}>{pending? total ? "…" : total}</button>
}
```

### HOOK_CALLBACK

`onFlush` and `onSettled` take a closure with no parameters, `onFlush(() => { … })`: its body is the run they schedule
(EF-7, EF-8).

```rx before
export default component App() {
  source open := true
  <button onClick={() => { onFlush(open) }}>x</button>
}
```

```rx after
export default component App() {
  source open := true
  <button onClick={() => { onFlush(() => { open := false }) }}>x</button>
}
```

### SETTLED_CLEANUP_UNOWNED

A callback passed to `onSettled` runs once and has no region to bind a cleanup to (EF-7). Setup with teardown is an
`effect` whose apply block returns the cleanup (EF-4, EF-5).

```rx before
export default component App() {
  source n := 0
  <button onClick={() => { onSettled(() => { return () => { log(n) } }) }}>x</button>
}
```

```rx after
export default component App() {
  source n := 0
  effect (n) { return () => { log($0) } }
  <button onClick={() => { n := n + 1 }}>x</button>
}
```


### STALE_PACKAGE

The installed signature, target files, runtime ABI or a resolved dependency contract disagree.
If the message names two signature versions, build the package with the compiler used by
the app or install matching versions. Leave the version marker in the generated file alone.
The same message with the code `PARSE` means the old signature is not in a package: it is a printed `.d.rx` beside your
own files. Print it again with the present compiler.
An unreadable link in an installed signature also means the package needs repair.
The editor marks the import that reaches the package, including through a barrel.
Follow the related location to its installed declaration.
A package records, for each dependency, a digest of each export it uses. A dependency that only
adds exports, or changes ones the package does not use, still passes. The message names the export
whose contract changed, or that is gone ("it no longer exports `x`").
Rebuild the named dependency with `rxc build --lib`, then rebuild its importers and re-exporting
packages in dependency order. Publish the entire generated `dist` directory together.
See [rebuilding installed packages](packages.md#rebuilding-installed-packages).

### REACTIVE_FEEDBACK

Effects or callbacks kept restarting one another: an effect that feeds its own inputs through `onFlush`,
`onSettled` or a callback, or a keyed child that remakes its own effect by changing its key. Trace writes
through callbacks, props, factories and other effects, and compute derived state with an equation.

The runtime counts every effect apply, `onFlush` and `onSettled` run on the page. After 1,000 of them with the
browser getting no turn for over a second, it slows them down rather than stopping them: each one waits for a
task of its own, so clicks and typing are answered in between. A burst of messages, a WebSocket replay or many
cached `await`s then finishes, a little later and with effects seeing only the latest values. Work that keeps
restarting itself through those turns for another second is the loop: the runs still waiting fail with this
error, which goes to the effect's `<Errored>` boundary or, without one, halts the page. A loop that waits for a
timer or a message each time is not detected. Fix the loop; don't catch the error.

### DRAFT_IDENTITY

A component can seed a draft from one entity and later send it with another entity’s live identifier.
The advice needs three things. The component writes `source draft := peek(props.…)`. A run of it uses
`draft` beside another field of its props, such as `props.note.id`, a separate `props.id`, or a local or
equation made from them. A place that uses the component, without a key, gives it a value that can be
replaced. A fixed entity, a row of an id list, a keyed use (`key={cur.id}`, or the same written as
`{for id in [cur.id] { <Editor note={cur} /> }}`) and an `effect changes (…)` that writes the draft give no
advice.

A draft that starts empty (`source draft := ""`) and holds what the user typed is advised in the same way when an
action or a handler uses it beside an id: `save(props.id, draft)`. So is a form made once from a prop, `form =
createForm({ initial: peek(props.note) })`. The editor may be in another file or package, or inside the component you
apply: `<Page id={selected} />` is advised when `Page` hands `props.id` to an editor. The message names the editor.

If replacing the entity should discard the draft, write `<Editor key={current.id} note={current} />`.
The editor and its registrations then end together. If edits should survive the switch, write the draft in
`effect changes (props.note.id) { … }` to keep what you mean to keep.

### DISPOSER_DROPPED

A `cleanup () => void` result is registered automatically when the call runs
during setup or an effect's apply. This also covers calls in a `forEach`, `map`,
`each`, a condition or a helper the apply calls. The release runs before the
effect's next run and when the component goes. An action, an async handler,
and an `onFlush` or `onSettled` callback own what they start, even when an
effect launched them. Keep the release there and call it when done, for
example in `finally`. A call the apply defers, such as
`later(() => start())`, runs when nothing collects it, so keep its release too.
The same holds for a listener the apply registers: what it starts is its own,
even when another effect's run makes it fire at once, as `focus()` fires a
focus listener. That run does not release it.
The checker follows unused local copies, declared method results such as
`bus.on(…)`, and releases returned from actions. It cannot prove that every
later path releases a stored handle.

A JS function that subscribes — to a DOM event, a store, a timer — usually answers the function that unsubscribes. Its
io declaration says so with a result of `() => void` or `VoidFunction` (EF-5a). Native aliases and wrappers preserve
the obligation across package boundaries. The checker refuses the statement
`listen(…)`, or `let stop = listen(…)` with `stop` never used. What the call set up would outlive the component, and a
handler that calls it would add another on every click. Keep the function and call it when the region ends: an effect's
cleanup (`return () => { stop() }`), or the handler that ends what the call started.

```rx before
-- module: ./keys.d.rx
export fn onShortcut(key: string, run: handler () => void): () => void
-- main
import { onShortcut } from "./keys.js"
export default component App() {
  source hits := 0
  effect () { onShortcut("k", () => { hits := h => h + 1 }) }
  <p>{hits}</p>
}
```

```rx after
-- module: ./keys.d.rx
export fn onShortcut(key: string, run: handler () => void): () => void
-- main
import { onShortcut } from "./keys.js"
export default component App() {
  source hits := 0
  effect () {
    let stop = onShortcut("k", () => { hits := h => h + 1 })
    return () => { stop() }
  }
  <p>{hits}</p>
}
```

### NAMED_NOT_CALLED

A statement that only names a function does nothing (EF-5b): `props.onCycle` in a handler never runs the callback, and
`return () => { stop }` as an effect's cleanup is a closure answering the record `{ stop }` (braces around names alone
are a record, not a block), so the listener `stop` would end outlives the component. TypeScript accepts both, and the
app runs without a sign. Call it: `props.onCycle()`, `() => { stop() }`.

```rx before
component Badge(props: { onCycle: () => void }) {
  <button onClick={() => { props.onCycle }}>cycle</button>
}
export default component App() {
  source n := 0
  <Badge onCycle={() => { n := n + 1 }} />
  <p>{n}</p>
}
```

```rx after
component Badge(props: { onCycle: () => void }) {
  <button onClick={() => { props.onCycle() }}>cycle</button>
}
export default component App() {
  source n := 0
  <Badge onCycle={() => { n := n + 1 }} />
  <p>{n}</p>
}
```

### UNTIL_PREDICATE

`until` waits for a condition to become true, so it takes a predicate, `until(() => e)` (AC-6). A plain value is read
once and never changes.

```rx before
export default component App() {
  source ok := false
  action wait() { await until(ok) }
  <button onClick={() => { wait() }}>{ok}</button>
}
```

```rx after
export default component App() {
  source ok := false
  action wait() { await until(() => ok) }
  <button onClick={() => { wait() }}>{ok}</button>
}
```

## Reactive scope and io

### ASYNC_CALLBACK

A helper called a callback that returns a promise (R-io-5). If the helper passes the promise back,
await the helper. If it needs an immediate answer, such as a `filter` predicate, load the data first
and pass a synchronous callback.

To ask for several things at once, write `cards = await Promise.all(ids.map(id => fetchCard(id)))`, or
`let [user, news] = await Promise.all([readUser(), readNews()])` in an action. It answers when every one has, in order,
and fails with the first that fails. The promises are written there, in the call: a list of them kept in a name is
refused, and so is `Promise` used in any other way. A function of a `.d.rx` whose parameter is declared as a list of
promises, `settled(asks: Promise<T>[])`, waits for a `map` written in its call too. In a component, two equations that each `await` are already asked
together.

```rx before
-- module: ./api.d.rx
export pure fn load(id: number): Promise<number>
-- main
import { load } from "./api"
fn apply(x, f) => f(x)
item = apply(1, load)
```

```rx after
-- module: ./api.d.rx
export pure fn load(id: number): Promise<number>
-- main
import { load } from "./api"
fn apply(x, f) => f(x)
item = await apply(1, load) catch => 0
```

### FUNCTION_ADAPTER

`f.call(…)`, `f.apply(…)` and `f.bind(…)` run a function on another receiver, or with arguments gathered elsewhere, and
the checker does not follow what the function changes or answers through them (R-io-5a). Call the function, or write a
closure.

```rx before
action note(tag: string, text: string) { log(tag, text) }
export default component App() {
  <button onClick={note.bind(null, "saved")}>save</button>
}
```

```rx after
action note(tag: string, text: string) { log(tag, text) }
export default component App() {
  <button onClick={() => { note("saved", "") }}>save</button>
}
```

| instead of | write |
| --- | --- |
| `f.call(null, x)` | `f(x)` |
| `f.apply(null, args)` | `f(...args)` |
| `f.bind(null, a)` | `x => f(a, x)`, where it is handed on |
| `[].push.apply(xs, ys)` | `xs.push(...ys)`, on a list of your own |

A field of that name is a field: `port.bind(close)` on a JS object is not refused.

### IO_IN_REACTIVE

Move commands to a handler or action. If a generated draft treats a read as IO, first check that
repeating it has no side effects. Then move just that binding to `import pure { lookup } from "catalog"`.
[Review the contract](libraries.md) before sharing it across callers.

An io function (an import without `pure`, `until`, an action) runs in imperative scope only: a handler, an action, an
effect's apply block (R-io-3, AC-6). An equation re-runs whenever its inputs change, so it may only ask pure questions.

A function you keep in a source counts too. If a view or an equation calls what the source holds, a function that
calls io is refused where you give it: as the first value, in a write, or as the argument of an action that stores it,
also one of another module or package. A helper that hands it on (`each(tick, put)`) and a JS function that could call it
from its answer (`debounce(tick)`) count as giving it. Give a function that only computes, or call the source from a handler.

```rx before
export default component App() {
  source ok := false
  done = until(() => ok)
  <p>{ok}</p>
}
```

```rx after
export default component App() {
  source ok := false
  action wait() { await until(() => ok) }
  <button onClick={() => { wait() }}>{ok}</button>
}
```

### ACTION_CALLED_IN_OWNED_SCOPE

An action is called from a handler or another action, never from an equation or the markup (R-io-3). Solid throws the
same code at run time.

```rx before
export default component App() {
  source n := 1
  action bump() { n := n + 1 }
  x = bump()
  <p>{x}</p>
}
```

```rx after
export default component App() {
  source n := 1
  action bump() { n := n + 1 }
  <button onClick={() => { bump() }}>{n}</button>
}
```

### ARGUMENT_COUNT

A call of an action passes one argument per parameter (AC-1f). A missing argument is `undefined` in the body and an
extra one is dropped, both silently, so the count is checked where the action is declared in the module.

```rx before
export default component App() {
  source n := 0
  action go(by: number) { n := n + by }
  <button onClick={() => { go(1, 2) }}>{n}</button>
}
```

```rx after
export default component App() {
  source n := 0
  action go(by: number) { n := n + by }
  <button onClick={() => { go(1) }}>{n}</button>
}
```

### IO_IN_FN

This `fn` declares state, so what its body computes is an equation, computed again whenever what it reads changes: an io
call there would run again too (R-io-2). Put the call in an action the `fn` answers.

A `fn` that declares nothing may call io, or choose between two writes: `fn send(op: Change) => op.join ?
joinShift(op.id) : leaveShift(op.id)`. It is then io itself: call it in a handler or an action, or hand it to whoever
writes (`save: send`). Its failure goes to the caller, which awaits it.

```rx before
fn createLog(ref n: number) {
  source last := 0
  sent = log(n)
  { last, sent }
}
export default component App() {
  source n := 1
  entry = createLog(n)
  <p>{entry.last}</p>
}
```

```rx after
fn createLog(ref n: number) {
  source last := 0
  action send() { log(n); last := n }
  { last, send }
}
export default component App() {
  source n := 1
  entry = createLog(n)
  <button onClick={() => { entry.send() }}>{entry.last}</button>
}
```

### ASYNC_STORE_SETTER

A draft block is a synchronous transaction on its draft `d` (ST-3b): it holds `let`, expressions and writes to `d`,
nothing that awaits, refreshes or calls io. Do that work in an action and write the result. Solid throws the same code
when a store setter returns a promise.

```rx before
export default component App() {
  source id := 1
  sel = draft(pre sel -> {}) { refresh id }
  <p>{sel}</p>
}
```

```rx after
export default component App() {
  source id := 1
  sel = draft(pre sel -> {}) { d[str(id)] := true }
  <p>{sel}</p>
}
```

### DRAFT_ESCAPES

Pass a live draft to a mutating helper through its declared import. A renamed import works.
Calling a local alias or a record field would give the helper a copy and silently lose the update.
The compiler also tracks which arguments a helper mutates through aliases and package exports,
so passing a reactive value outside its setter still reports `MUTATION_IN_PLACE`.

A library's draft (MO-10i) is its callback's only while the library's call of it runs: the library may take it back when
the callback returns, as Solid's store setter does. So a draft is a place, not a value. A read of it is a copy
(`let n = d.done`, `saved := d`), and its name stands only in its own callback: a closure made inside may run later (a
timer, an event, a `then`), when writing or reading the draft would touch nothing. Use the draft in the callback itself;
read what a later closure needs into a local first; loop with the statement, `for (const x of xs) { … }`, not with a
closure handed to `forEach`. The same code is reported for the other ways a draft could be kept: an `await` in the
callback (the library's call ends there), a callback made elsewhere (`setTodos(update)`: write the closure in the call,
so its parameter is known to be the draft), and the setter itself passed, stored or given another name (share the change
as an action that calls it). A closure given a name and used for nothing but the setter's argument is fine
(`bump = (d) => { … }`, `setTodos(bump)`): any other use of that name is this error. And what is called on a draft is a
method of plain data (an array's, a Map's, a Set's, a string's); a function one of them calls (`forEach`, `map`,
`sort`) is written in the call.

```rx before
-- module: ./store.d.rx
export pure fn makeStore(init: { done: number }): [{ done: number }, (update: (draft state: { done: number }) => void) => void]
export fn later(f: handler () => void): void
-- main
import { makeStore, later } from "./store.js"
export default component App() {
  [todos, setTodos] = makeStore({ done: 0 })
  <button onClick={() => { setTodos((d) => { later(() => { d.done := 1 }) }) }}>{todos.done}</button>
}
```

```rx after
-- module: ./store.d.rx
export pure fn makeStore(init: { done: number }): [{ done: number }, (update: (draft state: { done: number }) => void) => void]
export fn later(f: handler () => void): void
-- main
import { makeStore, later } from "./store.js"
export default component App() {
  [todos, setTodos] = makeStore({ done: 0 })
  <button onClick={() => { later(() => { setTodos((d) => { d.done := 1 }) }) }}>{todos.done}</button>
}
```

### DRAFT_WRITE_OUTSIDE_DRAFT

A draft block writes only its draft, `d` (ST-3a). Other sources are written by the event that changes them.

```rx before
export default component App() {
  source id := 1
  source other := {}
  selected = draft(pre selected -> {}) { other[str(id)] := true }
  <p>{selected}</p>
}
```

```rx after
export default component App() {
  source id := 1
  selected = draft(pre selected -> {}) { d[str(id)] := true }
  <p>{selected}</p>
}
```

## Failures and loading

### UNHANDLED_FAILURE

A value that can fail is read where nothing handles the failure (R-f-5). Wrap the reader in an `errored` region where
it is read. To make a rejection an answer instead, catch it at the `await`: `await f(x) catch (err) => alt`.

```rx before
export default component App() {
  source id := 1
  user = await fetch("u:" + id)
  <p>{user}</p>
}
```

```rx after
export default component App() {
  source id := 1
  user = await fetch("u:" + id)
  {errored fallback(e) { <p>failed: {e.message}</p> } { <p>{user}</p> }}
}
```

### CATCH_NOT_ON_AWAIT

A `catch` follows something other than an `await` (R-f-4). A value that failed is shown where it is read, by an
`errored` region around its readers; a `catch` belongs on the `await`, where it makes the rejection the answer. A rule
the user breaks is a value (`""` or a message), not a failure.

```rx before
export default component App() {
  source id := 1
  user = await fetch("u:" + id)
  <p>{user catch (e) => "unknown"}</p>
}
```

```rx after
export default component App() {
  source id := 1
  user = await fetch("u:" + id)
  {errored fallback(e) { <p>unknown</p> } { <p>{user}</p> }}
}
```

### UNCAUGHT_ACTION_FAILURE

An action catches its own failures (R-f-6): a handler cannot, since it does not await the action. Put a
`try { … } catch (e) { … }` in the body, or `catch (e) => alt` on the `await`. An `errored` boundary around a
component guards what it shows, not what its actions read: an action that reads a prop which can fail reads it, and
what is seeded or computed from it, inside its `try`. A form may read it first, `const id = props.task.id` and then
`try { await saveTask(id, draft) } …`, when a click cannot find it failed: only clicks, keys, typing or a submit start the action, the
read comes before the first `await`, and something that always shows around the button reads the value. A `key` does:
`<Editor key={task.id} task={task} />`. So does `{props.task.title}` in the form. When the value fails, the `errored`
region takes the form away. An action awaited by another action can
instead declare `rejects(C)` after its parameters: a failure of class `C` then rejects the promise its call answers,
and the awaiting action handles it (see `REJECTION_DROPPED`).

An action that declares nothing never fails, so awaiting one needs no `try`, also as `cart.add(id)` of a hook or a context.
`await props.save(id)` needs none in the component either. If an application gives it a function that can fail, the error
is there: catch in the function you give, or put the `try` in the component.

```rx before
export default component App() {
  source saved := ""
  action save() {
    let r = await fetch("save")
    saved := r
  }
  <button onClick={() => { save() }}>{saved}</button>
}
```

```rx after
export default component App() {
  source saved := ""
  action save() {
    let r = await fetch("save") catch (e) => "failed"
    saved := r
  }
  <button onClick={() => { save() }}>{saved}</button>
}
```

### REJECTION_DROPPED

An action that declares `rejects(…)` hands its failure to the promise its call answers (R-f-6). A call nobody awaits —
a statement, a handler that calls it without awaiting, `onClick={save}` — drops that promise, so the failure would
reach no one. Call it from an action that awaits it inside `try { … } catch (e) { … }`, or that declares `rejects(…)`
in turn.

A JS function whose declaration says `rejects(…)` is held to the same rule: in an action, `try { save(x); note :=
"saved" } catch (e) { … }` shows "saved" while the refusal becomes an unhandled rejection, since the `catch` never sees
a promise nobody awaited. A declaration with no `rejects(…)` makes no such claim and is not checked.

```rx before
-- module: ./api.d.rx
export error Refused
export fn save(name: string): Promise<void> rejects(Refused)
-- main
import { save } from "./api.js"
export default component App() {
  source note := ""
  action submit() {
    try {
      save("a")
      note := "saved"
    } catch (e) {
      note := e.message
    }
  }
  <button onClick={() => { submit() }}>save</button>
  <p>{note}</p>
}
```

```rx after
-- module: ./api.d.rx
export error Refused
export fn save(name: string): Promise<void> rejects(Refused)
-- main
import { save } from "./api.js"
export default component App() {
  source note := ""
  action submit() {
    try {
      await save("a")
      note := "saved"
    } catch (e) {
      note := e.message
    }
  }
  <button onClick={() => { submit() }}>save</button>
  <p>{note}</p>
}
```

The check follows the action, not its name: `alias = save; onClick={alias}`, `onClick={api.save}`, an imported
alias (its printed value carries `"rejects"`), `onClick={() => { return save() }}`, `onClick={() => ok ? save() :
save()}`, `onClick={() => ok && save()}`, `{ alias() }`, `log(save())`, `status := save()` and `let p = save()` with
`p` never used again all drop it. A promise is truthy, so `ok && save()` answers save's promise but `save() && 1`
drops it, even under `await` or `return`. A component that calls a prop from its handler or as a statement drops what
the prop answers too, so `<Button click={save} />` with `component Button(props: { click: () => void }) { <button
onClick={props.click}>save</button> }` is `REJECTION_DROPPED` at the application — through a wrapper that gives the
prop on, and through an imported component's printed `drops(["click"])`. The prop is followed however the
component reaches it: `<Button {...props} />` and `<button {...props}>` (a field written after the spread
overrides it), `<Button {...{ click: save }} />`, `q = props` then `q.click`, `{ click } = props`, `props[key]` with
`key = "click"` (a key the checker cannot read stands for every prop, printed `drops(["*"])`; props spread on an
element print `drops(["on*"])`, every handler). A prop's field
is followed too: `onClick={props.h.click}` prints `drops(["h.click"])`, and `<Button h={{ click: save }} />` is refused
while `h={{ click: safe, other: save }}` is not (only `click` is called). The record is followed however it is built —
a literal (the last field of a name wins, spreads included), an alias, a local `fn`'s result (`h={make()}`,
`{...make()}`), a wrapper that gives `h={props.h}` on or builds `h={{ click: props.click }}`, and an imported record or
an imported function's result by its printed value. An unreadable key in the path stands for every field
(`props.h[k]` prints `drops(["h.*"])`). A handler written after a spread of the props overrides it, so `<button
{...props} onClick={ok}>` prints `drops(["on*!onClick"])`: every handler but `onClick`. A closure's parameter shadows
what it names, so `run={(save) => save()}` calls the argument, not the action. For a JS component prop or
function parameter typed as a callback returning `void`, pass an action that catches the failure — also when the type
is an alias (`fn: Listener` with `type Listener = () => void`), the parameter of a method of a declared JS result (the
method's type an alias too), or of a method of what an `.rx` hook answers, here or installed.

A source can hold a different callback by the time you click. The checker
looks at its initial value and later writes, even when the action that
writes it appears after the handler. A write to `h.other` leaves `h.click`
alone. An unknown key might write either field.

There are two ways to lose a failure here.

- `h.click := save` calls `save` as an updater (W-1a). Nothing handles
  the promise it returns.
- `h.click := c => save` stores the action itself. A later handler that
  calls `h.click()` must handle its failure. This also applies to a named
  updater, an alias, or a block that returns the action through a local.

Use an action that catches the failure, or await the stored callback
inside a `try` block. The [runtime controls](../ref/compile/rejection-control.ts)
exercise both forms with a failing save.

Imported records are known by their printed summaries, which combine
possible fields from different branches. An exported source includes
callbacks present at initialization and callbacks stored by later writes.
When a whole-record updater moves an action between known fields, the
summary follows its possible failures even through several moves. Moving
an action inside a nested field updater or adding a previously unknown
field can lose this information. Older checkers can miss a drop
when a new signature uses a path such as `h.click` or a pattern with an
exception such as `on*!onClick`. Keep the compiler and tooling in sync.
A callback declared to return a promise leaves handling it to the host.

The check also follows a function that returns the action, as in `onClick={pick(ok)}` where `fn pick(ok) =>
ok ? save : other`, imported, through a barrel or from an installed package. Awaiting it (`await (ok ? save() :
alias())` and `await pick(ok)()` too), binding it to a local the block surely awaits later, or returning it from an
action that declares `rejects(…)` handles it.

A local that holds the promise must be awaited, returned or bound again on every path after its `let`: `let p =
save(); log(p)` only passes it on, `if (ok) { await p }` skips it when `ok` is false, `if (busy) { return }` before
the `await` leaves it behind, and a `let p = …` of the same name before the `await` hides it — each is
`REJECTION_DROPPED`. A write before `await p` is fine. A literal left side that surely runs the right one,
`await (true && p)` or `return false || p`, handles it; `await (ok && p)` does not, since `ok` may be false. An intervening `await other()` can leave the
rejection unhandled while the action waits. Await `p` first on every branch. It fails with the classes
the action declares, so `catch (e: Declined)` covers it.

```rx before
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  <button onClick={() => { save() }}>{status}</button>
}
```

```rx after
export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }
  action submit() { try { await save() } catch (e) { status := "failed" } }
  <button onClick={() => { submit() }}>{status}</button>
}
```

### REJECTING_FUNCTION_VALUE

A function that can reject (`rejects(…)`) is called where its promise is awaited, handed straight to a function that
takes the promise, or named by a field of a record (R-f-6a). Kept any other way — an item of a list, a second name for it,
a source, a field JavaScript calls by itself such as `toString` — its calls can no longer be followed, and one that drops
the promise would lose the failure. Keep a function that handles the failure instead. The rule is a restriction: the
program below works, since its one call is awaited, and it is refused because the list hides which calls there are. Where
a call that drops the promise is found through the list, that call is reported instead (`REJECTION_DROPPED`), once.

```rx before
-- module: ./api.d.rx
export error Refused
export fn save(name: string): Promise<void> rejects(Refused)
-- main
import { save } from "./api.js"
export default component App() {
  source note := ""
  steps = [save]
  action go() {
    try { await steps[0]("a") } catch (e) { note := e.message }
  }
  <button onClick={() => { go() }}>save</button>
  <p>{note}</p>
}
```

```rx after
-- module: ./api.d.rx
export error Refused
export fn save(name: string): Promise<void> rejects(Refused)
-- main
import { save } from "./api.js"
export default component App() {
  source note := ""
  action keep(name: string) {
    try { await save(name) } catch (e) { note := e.message }
  }
  steps = [keep]
  <button onClick={() => { steps[0]("a") }}>save</button>
  <p>{note}</p>
}
```

Handing one to a call is `REJECTION_DROPPED` when nothing says what becomes of the promise:

- an `.rx` function handles it when every use of the parameter awaits or answers its call: `action run(f) { try { await
  f() } catch (e) { … } }`. A field of a record is judged by itself: `action run(o) { try { await o.run() } catch (e) {
  … } }` takes `run({ run: save, label: "Save" })`. The compiler infers this and prints it in the signature
  (`accepts(["0"])`, `accepts(["0.run"])`), so it holds across modules and packages;
- a component is held to what it does with each prop, in a loop too: `for a in props.actions { <button onClick={() => {
  a.run() }}>…` drops what `a.run` answers, so `actions={[{ label: "Save", run: save }]}` is `REJECTION_DROPPED` where the
  component is applied, and not when it awaits `a.run()` in an action that catches;
- a JS function handles it when its declaration says the parameter answers a promise: `queryFn: () => Promise<T>`,
  `onSubmit: (v: Values) => Promise<void>`. One typed `() => void`, `any`, `unknown` or `Function` does not say so. If
  the library does await it, declare that; if not, pass a function that catches.

### NOT_AN_ERROR_CLASS

A `catch` or `errored` that names a class narrows to error classes declared with `error` (R-f-1). Declare the class,
or drop the name to take any failure.

```rx before
export default component App() {
  source id := 1
  user = await fetch("u:" + id)
  {errored fallback(e: Missing) { <p>{e.message}</p> } { <p>{user}</p> }}
}
```

```rx after
export default component App() {
  source id := 1
  user = await fetch("u:" + id)
  {errored fallback(e) { <p>{e.message}</p> } { <p>{user}</p> }}
}
```

### ROW_NARROWER_THAN_INFERRED

A declared row (`lane`, `fails(…)`) says less than the value does (CN-4a, RG-7e). Widen the declaration, or drop it and
let the compiler infer it.

```rx before
export default component App() {
  source id := 1
  user: lane string = await fetch("u:" + id)
  <p>{user}</p>
}
```

```rx after
export default component App() {
  source id := 1
  user: lane pending fails(Error) string = await fetch("u:" + id)
  {errored fallback(e) { <p>failed</p> } { <p>{user}</p> }}
}
```

### UNGUARDED_SNAPSHOT

A handler reads a value as a snapshot when it can have no value yet (a first load) or can fail, so the click sees no
value or throws (R-8). Put the element inside the `loading` / `errored` regions whose content reads the value, with
`disabled={pending? x}` while a new question is out; or read it in the handler inside `try { … } catch (e) { … }`. The region must read the
value itself, not only `pending? x`: a probe takes no failure, so a region that reads `x` only through `pending?` stays
on its content when `x` fails, and the click throws.

No region helps `onBlur`, `onFocusOut`, or the `onChange` of a text field: when `x` fails, the browser takes the focused
field away and fires them as it does. Read the value inside `try { … } catch (e) { … }`, or read what the field keeps
(`source draft := peek(x.title)`).

```rx before
export default component App() {
  source id := 1
  user = await fetch("u:" + id)
  <button onClick={() => { log(user) }}>show</button>
}
```

```rx after
export default component App() {
  source id := 1
  user = await fetch("u:" + id)
  {errored fallback(e) { <p>failed</p> } {
    {loading fallback { <p>loading…</p> } {
      <button disabled={pending? user} onClick={() => { log(user) }}>{user}</button>
    }}
  }}
}
```

### GUESS_WHILE_LOADING

A click can start a guess on a value while that value is loading a new question: its question reads what the click
reads (a selection, a row), and the element is neither inside the `loading` region that shows the value nor disabled
while it loads (AC-3a). The guess composes on the previous answer, and the new answer replaces it (D-34), so the
user's change disappears while its action is out. Put the element inside the value's `loading` region, give it
`disabled={pending? x}`, or keep the pending change in a source of its own until it lands. Solid warns
`OPTIMISTIC_WRITE_WHILE_LOADING` at run time for the same case.

The same code is given for a guess built from a value that has no first answer yet: `guess rows := rs => [...rs, r]`
runs its function on nothing and throws. Put the element inside the `loading` region that shows the value, or give the
value a first paint: `rows = await f() -> []`. A callback the parent gives is followed: the message then names the prop.

Solid 2.0.6 corrected the outside probe when selection changes under a guess
(05 DV-22). Earlier versions could also leave a control enabled inside a held
`loading on(sel)` region. The outside probe alone does not establish the
verdict in that region. Test the verdict in the handler too, where it
reads `true` (R-12): `onClick={() => { if (!(pending? x)) { flip(it.id) } }}`, or keep the pending change in a source
of its own.

```rx before
export default component App() {
  source sel := 1
  source detail = await fetch("issue:" + sel)
  action rename(t: string) {
    try {
      guess detail := d => d == null ? d : { ...d, title: t }
      await fetch("rename:" + sel + "," + t)
      refresh detail
    } catch (e) {
      log(e)
    }
  }
  errored fallback(e) { <p>failed</p> } {
    loading on(sel) fallback { <p>loading…</p> } {
      <h2>{detail.title}</h2>
    }
  }
  <button onClick={() => { sel := sel + 1 }}>next</button>
  <button onClick={() => { rename("Bravo") }}>rename</button>
}
```

```rx after
export default component App() {
  source sel := 1
  source detail = await fetch("issue:" + sel)
  action rename(t: string) {
    try {
      guess detail := d => d == null ? d : { ...d, title: t }
      await fetch("rename:" + sel + "," + t)
      refresh detail
    } catch (e) {
      log(e)
    }
  }
  errored fallback(e) { <p>failed</p> } {
    loading on(sel) fallback { <p>loading…</p> } {
      <h2>{detail.title}</h2>
    }
  }
  <button onClick={() => { sel := sel + 1 }}>next</button>
  <button disabled={pending? detail} onClick={() => { rename("Bravo") }}>rename</button>
}
```

### ASYNC_OUTSIDE_LOADING_BOUNDARY

In a client-only build, a value with no answer yet and no `loading` region above it shows nothing until it
answers (CN-3d). Put it under `loading fallback { … } { … }`, or give the await a first paint, `await f() -> v`. Later
answers are transitions and need no region.

The Vite plugin knows a client-only build from its options. `rx-tsc` and the editor take a folder with an `index.html`
and a `vite.config` that names no `ssr` for one. If they are wrong, say so in `package.json`:
`"reactivescript": { "client": false }`. With `rxc check`, pass `--spa`.

```rx before spa
-- module: ./api.d.rx
export pure fn getProduct(id: string): Promise<{ name: string }>
-- main
import { getProduct } from "./api.js"
export default component App() {
  source id := "a"
  product = await getProduct(id)
  errored fallback(e) { <p>error: {e.message}</p> } {
    <p>{product.name}</p>
  }
}
```

```rx after spa
-- module: ./api.d.rx
export pure fn getProduct(id: string): Promise<{ name: string }>
-- main
import { getProduct } from "./api.js"
export default component App() {
  source id := "a"
  product = await getProduct(id)
  errored fallback(e) { <p>error: {e.message}</p> } {
    loading fallback { <p>loading…</p> } { <p>{product.name}</p> }
  }
}
```

Fences marked `spa` are checked as a client-only build: a served page shows the server's first frame, so the same
program is clean when it is server-rendered.

### LOADING_ON_OUTSIDE_HOLD

A value is read outside the `loading on(x)` region that waits on it, so that read holds the change: the region's
fallback never shows and the old content stays up with no sign of the wait (CN-3e). Move the read under the region, or
read `latest x` there. Solid warns with the same code at run time.

```rx before
export default component App() {
  source id := 1
  data = await fetch("d:" + id)
  {errored fallback(e) { <p>error: {e.message}</p> } {
    <div>{loading on(id) fallback { <p>spinner</p> } { <p>{data}</p> }} {loading fallback { <p>spinner</p> } { <p>{data}</p> }}</div>
  }}
}
```

```rx after
export default component App() {
  source id := 1
  data = await fetch("d:" + id)
  {errored fallback(e) { <p>error: {e.message}</p> } {
    <div>{loading on(id) fallback { <p>spinner</p> } { <p>{data}</p> }} {loading on(id) fallback { <p>spinner</p> } { <p>{data}</p> }}</div>
  }}
}
```

### LATER_NOT_LIFTED

A call that answers later — a `fn` whose own body awaits, or an import whose signature says `pending` — is lifted to a
flight of its own wherever an equation, a view read, an effect's input or a provision reads it (07 §3). The following uses have
no flight to lift it to, and there the call's promise would be the value, rendered as `{}` or joined as
`[object Promise]`:

- A component displays `{props.label(id)}` directly. Passing `label={load}` or `label={x => load(x)}` would display a
  promise if `load` answers later. Resolve the value in an equation and pass the answer, or declare a promise-returning
  prop and explicitly await the call in the component. This check follows direct forwarding through RX packages.
- inside a closure (`ids.map(x => load(x))`), or a function that answers later handed as a value (`ids.map(load)`,
  `ids.map(cb)` with `fn cb(x) { load(x) }`, an alias `get = load`, an import through a barrel): the callee calls it
  once per item, with no flight to lift. Give each item a component that asks it in an equation. A callback is not
  refused where a declaration says what it answers: given in a record or array to a JS call (a library's
  `queryFn: () => load(id)` or `queryFn: cb`), handed to a JS function called by name (`run(cb)`), or to a
  method whose own declaration answers later (`client.fetch(() => load(id))`, lifted whole). RX's own callees declare
  nothing: a collection method (`xs.map`, `xs.filter`, …), the prelude's `map`/`filter`/`every`, and an RX `fn` —
  local, an equation that names one (`g = each`), or imported from an `.rx` module, a barrel or an installed RX
  library (its body calls its parameter as a plain function; its signature says nothing of what a callback answers)
  are refused, and so is a record or array an RX `fn` is handed (`each({ cb: x => load(x) })`, `each({ cb: load })`).
  What a trusted JS callee does with the promise is its declaration's word, not proven.
- in a `fn` body, where the answer is used (`load(id) + 1`, `load(id).name`, `f(load(id))`, a condition). The body's
  answer itself — its last expression, an `if` branch, the right of `&&`, `||`, `??` — is passed on, and the caller
  lifts the fn's call. Ask the call in an equation and pass its answer in. An `await` of the body's own is the same,
  stricter: it lowers only as the fn's last step (its tail, an `if` branch, the operand of a `catch`); one used in an
  operand or on the right of `&&` is refused (`fn f(id) { (await get(id) catch (e) => "") + "!" }`).
- an `await` written inside an expression closure of reactive scope (`ids.map(x => await load(x))`,
  `each(ids, x => await load(x))`, `f = x => await load(x)`, `fn all(xs) { xs.map(x => await load(x)) }`, a prop of
  an RX component `<Item cb={x => await load(x)} />`), however
  the closure is handed on: only an equation's result, a view read and a `fn`'s last step are waited for, and the
  closure has no flight of its own to wait in. Give each item a component that awaits in an equation. Where a
  declaration takes the callback (`queryFn: () => await load(id)` in an options record, or a JS function called by
  name), hand it the call itself, without the `await` (`queryFn: () => load(id)`). In a handler or an action, bind it
  in a statement (`let v = await load(x)`); an expression closure there is `AWAIT_IN_EXPRESSION`.

```rx before
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source ids := [1, 2]
  <ul>{loading fallback { <i>…</i> } { {for t in ids.map(x => load(x)) { <li>{t}</li> }} }}</ul>
}
```

```rx after
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
component Item(props: { id: number }) {
  t = load(props.id)
  <li>{t}</li>
}
export default component App() {
  source ids := [1, 2]
  <ul>{loading fallback { <i>…</i> } { {for x in ids { <Item id={x} /> }} }}</ul>
}
```

```rx before
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
fn plus(id: number) { load(id) + "!" }
export default component App() {
  source id := 1
  <p>{loading fallback { <i>…</i> } { <b>{plus(id)}</b> }}</p>
}
```

```rx after
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
fn plus(t: string) { t + "!" }
export default component App() {
  source id := 1
  u = load(id)
  <p>{loading fallback { <i>…</i> } { <b>{plus(u)}</b> }}</p>
}
```

An `await` in a closure is refused the same way, and rewritten the same way:

```rx before
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source ids := [1, 2]
  <p>{loading fallback { <i>…</i> } { <b>{ids.map(x => await load(x) catch (e) => "e")}</b> }}</p>
}
```

```rx after
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
component Item(props: { id: number }) {
  t = await load(props.id) catch (e) => "e"
  <b>{t}</b>
}
export default component App() {
  source ids := [1, 2]
  <p>{loading fallback { <i>…</i> } { {for x in ids { <Item id={x} /> }} }}</p>
}
```

A named `fn` handed as a value is the closure that calls it:

```rx before
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source ids := [1, 2]
  <p>{loading fallback { <i>…</i> } { <b>{ids.map(load)}</b> }}</p>
}
```

```rx after
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
component Item(props: { id: number }) {
  t = load(props.id)
  <b>{t}</b>
}
export default component App() {
  source ids := [1, 2]
  <p>{loading fallback { <i>…</i> } { {for x in ids { <Item id={x} /> }} }}</p>
}
```

An `await` of a `fn` body's own that the body uses:

```rx before
fn shout(id: number) { (await fetch(`u${id}`) catch (e) => "err") + "!" }
export default component App() {
  source id := 1
  <p>{loading fallback { <i>…</i> } { <b>{shout(id)}</b> }}</p>
}
```

```rx after
fn shout(t: string) { t + "!" }
export default component App() {
  source id := 1
  u = await fetch(`u${id}`) catch (e) => "err"
  <p>{loading fallback { <i>…</i> } { <b>{shout(u)}</b> }}</p>
}
```

## Components, regions and contexts

### UNBOUND

Display a number with `String(n)` or a template literal. Use `str(record)` to show data as JSON.

For a copy of a record, write `{ ...record }`. For a whole numeric string, use `Number(text)`.
For prefix parsing or a particular radix, import a deterministic helper. A JSON parser should
handle invalid input and check the shape it returns. Use `import pure` only when the operation
is safe to repeat. Read the clock through an ordinary JS import in a handler or action and
write the result to a source.

The name is not declared where it is read. A component sees its declaration site, not its caller (RG-7a): pass the
value as a prop, provide it in a context, or import it.

```rx before
component Row(props) { <p>{caption}</p> }
component List(props) {
  caption = "hi"
  <Row />
}
export default component App() {
  <List />
}
```

```rx after
component Row(props: { caption: string }) { <p>{props.caption}</p> }
component List(props) {
  caption = "hi"
  <Row caption={caption} />
}
export default component App() {
  <List />
}
```

`props` is a name only in a component that declares it: `component Lane()` has none (RG-4b), and a read of
`props.col` there would be `undefined`. Declare what it takes.

```rx before
component Lane() { <h3>{props.col}</h3> }
export default component App() {
  <Lane col="todo" />
}
```

```rx after
component Lane(props: { col: string }) { <h3>{props.col}</h3> }
export default component App() {
  <Lane col="todo" />
}
```

### CONTROLLED_WITHOUT_CHANGE

A JS component that keeps a value of its own — a dialog's `open`, a switch's `checked`, the tabs' `value` — takes it
either controlled (the value given, and its change handed back through a callback) or uncontrolled (a first value it
then keeps). Its declaration says which props are which: `controls(open by onOpenChange default defaultOpen)` (MO-11t).
Given `open` that can change and no `onOpenChange`, the component no longer changes `open` itself and has nowhere to
send the change: its close button and Escape do nothing. Give the callback and write the value back, or give the
`default…` prop instead and let the component keep it. A constant (`open={true}`) is meant and is not refused.

```rx before
-- module: ./ui.d.rx
export component Dialog(props: { open?: boolean; defaultOpen?: boolean; onOpenChange?: handler (open: boolean) => void; children?: View }) controls(open by onOpenChange default defaultOpen)
-- main
import { Dialog } from "./ui.js"
export default component App() {
  source open := false
  <button onClick={() => { open := true }}>open</button>
  <Dialog open={open}><p>hi</p></Dialog>
}
```

```rx after
-- module: ./ui.d.rx
export component Dialog(props: { open?: boolean; defaultOpen?: boolean; onOpenChange?: handler (open: boolean) => void; children?: View }) controls(open by onOpenChange default defaultOpen)
-- main
import { Dialog } from "./ui.js"
export default component App() {
  source open := false
  <button onClick={() => { open := true }}>open</button>
  <Dialog open={open} onOpenChange={(v) => { open := v }}><p>hi</p></Dialog>
}
```

### DEFAULT_PROP_CHANGES

The `default…` prop of a controlled pair (`controls(checked by onChange default defaultChecked)`, MO-11t) is read once,
as the component mounts. Given a value that changes, the component shows the first and ignores the rest: the app's
later writes never reach it. Make it controlled (the value with its change callback), or, if the first value is what
you mean, name it as a snapshot (`source first := peek(enabled)`) and pass that.

```rx before
-- module: ./ui.d.rx
export component Switch(props: { checked?: boolean; defaultChecked?: boolean; onChange?: handler (on: boolean) => void }) controls(checked by onChange default defaultChecked)
-- main
import { Switch } from "./ui.js"
export default component App() {
  source enabled := true
  <button onClick={() => { enabled := !enabled }}>flip</button>
  <Switch defaultChecked={enabled} />
}
```

```rx after
-- module: ./ui.d.rx
export component Switch(props: { checked?: boolean; defaultChecked?: boolean; onChange?: handler (on: boolean) => void }) controls(checked by onChange default defaultChecked)
-- main
import { Switch } from "./ui.js"
export default component App() {
  source enabled := true
  <button onClick={() => { enabled := !enabled }}>flip</button>
  <Switch checked={enabled} onChange={(v) => { enabled := v }} />
}
```

### UNKNOWN_COMPONENT

A capitalised tag names a component declared or imported in this module (RG-4a). A JS import is a component only
when its `.d.rx` declares one: `export component X(props: { … })` (MO-11a). For a package with none, the message gives
the file to write, `rx-types/<package>.d.rx`, and the `npx rx-declare` command that drafts it from the package's types
(MO-8k); the Vite plugin and the editor draft one on their own unless that is turned off (MO-8l).

```rx before
export default component App() {
  <Nope />
}
```

```rx after
component Nope(props) { <p>nope</p> }
export default component App() {
  <Nope />
}
```

A kit's compound part is a member of an object, `<Dialog.Trigger>`: the `.d.rx` declares each member by its written
name, `export component Dialog.Trigger(props: { … })` (MO-11q), and a member it does not declare is unknown.

A tag may also apply a prop: `<props.icon />`, or `<Icon />` for `{ icon: Icon }`. The props' type must say it is one,
`icon: Component` (RG-4e). A name in lower case is the HTML element.

```rx before
component Star() { <i>*</i> }
component Card(props: { icon }) { <p><props.icon /></p> }
export default component App() { <Card icon={Star} /> }
```

```rx after
component Star() { <i>*</i> }
component Card(props: { icon: Component }) { <p><props.icon /></p> }
export default component App() { <Card icon={Star} /> }
```

What is given to such a prop is named, so that it can be checked: a component, `cond ? A : B`, or a prop typed
`Component`. A value from JavaScript, `icon={icons.star}`, is refused; declare it as a component of its module (MO-11a).

### KEY_NOT_SCALAR

A component's `key` is compared with the one before it, so it is a string or a number (RG-2e). A record is no good there:
the page holds one object for a source, whatever the program puts in it, so `key={user}` would keep the page of the user
who was there before. Give it the record's id. For two values, make one string of them: `` key={`${team}-${user.id}`} ``.

The compiler refuses a key it knows to be a record or a list. When it cannot know (an `any` from JavaScript), the same
error comes when the key is read, and shows in the nearest `errored`.

```rx before
component Page(props: { name: string }) {
  source draft := peek(props.name)
  <input value={draft} onInput={e => { draft := e.currentTarget.value }} />
}
export default component App() {
  source user := { id: 1, name: "Ann" }
  <Page key={user} name={user.name} />
}
```

```rx after
component Page(props: { name: string }) {
  source draft := peek(props.name)
  <input value={draft} onInput={e => { draft := e.currentTarget.value }} />
}
export default component App() {
  source user := { id: 1, name: "Ann" }
  <Page key={user.id} name={user.name} />
}
```

### KEY_IS_IDENTITY

`key={…}` on a component says which identity it lives by (RG-2e): the component starts over when it changes, and it is
not given to the component. A component that has a prop named `key` would never get it. Rename the prop. If it is not
yours to rename, pass it in a spread, which is always a prop: `<Page {...{ key: v }} />`.

```rx before
component Tab(props: { key: string; label: string }) {
  <p>{props.key}: {props.label}</p>
}
export default component App() {
  <Tab key="a" label="one" />
}
```

```rx after
component Tab(props: { name: string; label: string }) {
  <p>{props.name}: {props.label}</p>
}
export default component App() {
  <Tab name="a" label="one" />
}
```

### RENDERS_ESCAPES

A child can borrow a table for operations such as `props.table.getPageCount()` and a handler's
`props.table.nextPage()`. Check the operation named in the diagnostic against the library declaration.
A page count should return a number. A command returning `void` belongs inside a handler body.
If the child stores the table, reads a field by a dynamic key or passes the table to an unknown consumer,
give it the page count and a handler instead. This also works with an older package whose signature
does not describe the child's operations.

A JS fn declared `renders` (a headless table) has the components it is given checked where its result is bound, so
that is where the result must be rendered (MO-11l). The result, and anything that may hold a part of it — an alias, a
record or an array holding it, a field read out of it (`table.rows`), a row of a `for` over it, what a call given it
returns — stays in the region it is bound in: passed to a component, provided, exported, written to a source, thrown, or
handed to a call that may keep it, it could be rendered under other boundaries and providers than the ones it was
checked under. Render it in the view where it is bound. What leaves that view is a primitive made of it: `str(row.id)`,
a template, arithmetic, a comparison, `len(table.rows)`; a part its declaration types as a primitive
(`getPageCount: () => number`, `rows: { id: string }[]`); and a handler that only calls it,
`onPress={() => { table.nextPage() }}`, gives nothing away. A method is taken to keep nothing of what it is given only
when the declaration names it (`methods(setSorting)`) and it is called on the value's own name. A library whose result is rendered elsewhere declares
where: `renders(later)` with a component prop that `renders` it, or `renders(root, …)` for a root of its own. The same
code is reported where a prop that `renders` (MO-11o) is given a value the checker cannot name the components of: a
prop, a parameter, a source, a provision, or a value another `.rx` module made.

```rx before
-- module: ./table.d.rx
export pure fn createTable(ref options: { columns: { cell: Component }[] }): any renders
export pure fn flexRender(comp: any, props: any): any
-- main
import { createTable, flexRender } from "./table.js"
component Cell() {
  <b>cell</b>
}
component Grid(props: { table: any }) {
  <p>{for c in props.table.cells { <span>{flexRender(c, {})}</span> }}</p>
}
export default component App() {
  table = createTable({ columns: [{ cell: Cell }] })
  <Grid table={table} />
}
```

```rx after
-- module: ./table.d.rx
export pure fn createTable(ref options: { columns: { cell: Component }[] }): any renders
export pure fn flexRender(comp: any, props: any): any
-- main
import { createTable, flexRender } from "./table.js"
component Cell() {
  <b>cell</b>
}
export default component App() {
  table = createTable({ columns: [{ cell: Cell }] })
  <p>{for c in table.cells { <span>{flexRender(c, {})}</span> }}</p>
}
```

### RESULT_AS_VALUE

For a factory with an async field, read that field under its loading and error boundaries.
For example, pass `user={result.user}` to a card inside the boundaries. The reload button
can use `onClick={result.reload}` outside them. Passing `result` as a whole hides which
field the card reads.

A JS result whose fields hold or fail (`useQuery(…): { data: pending fails(Error) T; isFetching: boolean }`, MO-10f) is
read a field at a time: `todos.data` is checked where it is read, so every read of it has to be one the checker sees.
The result itself is therefore not a value. Passed to a component, returned by a closure, provided, exported, written to
a source, spread or put in a record, it would be read on the other side as a plain value, with no `errored` or `loading`
asked for. Read the field where the result is bound and pass that: the field carries its rows (a prop, a provision and
an export all do). Another name for the result is an equation (`q = todos`); comparing or testing it (`todos == null`)
reads no field. To pass the whole result to a component, type the prop with the rows on its fields
(`props: { query: { data: pending fails(Error) T; isFetching: boolean } }`): the component then reads it as the result
is read. The same code is reported for a read that is not a field the declaration names: an inherited method
(`todos.valueOf()` answers the result itself), or a field the `.d.rx` leaves out (declare it).

```rx before
-- module: ./query.d.rx
export pure fn useQuery(key: string): { data: pending fails(Error) any; isFetching: boolean }
-- main
import { useQuery } from "./query.js"
component List(props: { query: any }) {
  <ul>{for t in props.query.data { <li>{t}</li> }}</ul>
}
export default component App() {
  todos = useQuery("todos")
  {errored fallback(e) { <p>failed</p> } { <List query={todos} /> }}
}
```

```rx after
-- module: ./query.d.rx
export pure fn useQuery(key: string): { data: pending fails(Error) any; isFetching: boolean }
-- main
import { useQuery } from "./query.js"
component List(props: { items: any }) {
  <ul>{for t in props.items { <li>{t}</li> }}</ul>
}
export default component App() {
  todos = useQuery("todos")
  {errored fallback(e) { <p>failed</p> } { <List items={todos.data} /> }}
}
```

### DUPLICATE_WIRE_ID

A declared JS error class crosses from the server to the client as itself (SV-5a), named by its declaration: its
package's name and the path below it, or, in a package with no name, the path below the nearest `package.json`. Two
declarations in unnamed packages can come out alike (`err.d.rx#Gone` in two folders that each hold a
`{"type":"module"}`), and nothing would tell the client which class the server sent. Give the `package.json` above one
of them a `"name"`.

```rx before
-- module: ./web/package.json
{ "type": "module" }
-- module: ./web/err.d.rx
export error Gone
-- module: ./server/package.json
{ "type": "module" }
-- module: ./server/err.d.rx
export error Gone
-- main
import { Gone } from "./web/err.js"
import { Gone as Lost } from "./server/err.js"
export default component App() {
  <p>ok</p>
}
```

```rx after
-- module: ./web/package.json
{ "name": "web", "type": "module" }
-- module: ./web/err.d.rx
export error Gone
-- module: ./server/package.json
{ "type": "module" }
-- module: ./server/err.d.rx
export error Gone
-- main
import { Gone } from "./web/err.js"
import { Gone as Lost } from "./server/err.js"
export default component App() {
  <p>ok</p>
}
```

### COMPUTED_KEY_NOT_IMPORTED

A record field may be keyed by a value, `{ [K]: e }` (E-13), for JavaScript that recognizes objects by a key: a
library's brand symbol, which its functions read back (`form[INTERNAL]`). The key is read once, where the record is
made, so it is a value a JavaScript module exports. A key the program binds (a source, an equation, a parameter) could
change after the record is made: import the key, or write the field by name.

```rx before
export default component App() {
  source key := "a"
  r = { [key]: 1 }
  <p>{r == null}</p>
}
```

```rx after
-- module: ./brand.d.rx
export const BRAND: unique symbol
-- main
import { BRAND } from "./brand.js"
export default component App() {
  r = { [BRAND]: 1, label: "a" }
  <p>{r.label}</p>
}
```

### COMPONENT_AS_VALUE

A component is applied in markup, `<Greeting name="x" />`, not stored or called as a function (RG-4a). The exception is
what takes a component: a factory's arguments (`createRouter({ routes: [{ path: "/", component: Home }] })`), a
prop typed `Component` (RG-4e, MO-11c, MO-11f), and the arguments of any other JS call, where a library may render
it anywhere: there it is checked under a root of its own, with nothing above the call credited (MO-11s, below).

```rx before
component Greeting(props) { <p>{props.name}</p> }
export default component App() {
  x = Greeting
  <p>{x}</p>
}
```

```rx after
component Greeting(props: { name: string }) { <p>{props.name}</p> }
export default component App() {
  <Greeting name="x" />
}
```

Inside the component that takes it, such a prop is applied, `<props.icon />`, given to another prop typed `Component`,
named in an equation (`Icon = props.icon`), or tested (`if props.icon`). Anything else would show or keep a function:

```rx before
component Star() { <i>*</i> }
component Card(props: { icon: Component }) { <p>{props.icon}</p> }
export default component App() { <Card icon={Star} /> }
```

```rx after
component Star() { <i>*</i> }
component Card(props: { icon: Component }) { <p><props.icon /></p> }
export default component App() { <Card icon={Star} /> }
```

Where a library renders the components it is given is said in its `.d.rx`, in one vocabulary (MO-11r): a fn handing
back a `Component` renders them inside it; `renders` where its result is bound (only for an API that renders them in that region: a table whose cells the same view renders); `renders(root, ctx…)` under a root of its
own; `renders(later)` in a value its result carries, rendered by a JS component's prop declared `renders T`; and
`nests(children in component)` or `nests(component under parent)` say the tree. A component carried by `renders(later)`
that no `renders` prop reaches would be checked nowhere, so it is refused where it is passed:

```rx before
-- module: ./tsr.d.rx
export pure fn createRootRoute(options: { component?: Component }): any renders(later)
export component Inspector(props: { router: any })
export component RouterProvider(props: { router: renders any })
-- main
import { createRootRoute, Inspector } from "./tsr.js"
component Root() {
  <main>home</main>
}
rootRoute = createRootRoute({ component: Root })
export default component App() {
  <Inspector router={rootRoute} />
}
```

```rx after
-- module: ./tsr.d.rx
export pure fn createRootRoute(options: { component?: Component }): any renders(later)
export component Inspector(props: { router: any })
export component RouterProvider(props: { router: renders any })
-- main
import { createRootRoute, RouterProvider } from "./tsr.js"
component Root() {
  <main>home</main>
}
rootRoute = createRootRoute({ component: Root })
export default component App() {
  <RouterProvider router={rootRoute} />
}
```

A JS fn that says none of these (or a JS import with no declaration) still takes a component: it is checked the most
cautious way, under a root of its own (MO-11s). It must then stand on its own: an `errored`, a `loading` or a `provide`
above the call does not count, so one it needs is refused as `UNHANDLED_FAILURE` or `CONTEXT_NOT_FOUND` there. Give the
component its own boundary, or say in the declaration where the library renders it.

### INSTANTIATION_NOT_BOUND

Bind an instance once in an equation such as `x = f(…)`. Use `x` in the view or handler (E-9, RG-6).
For a [calculation](language.md#calculations), return the expression directly. A block ending in the
name of its own equation publishes that equation and needs an instance.

```rx before
export default component App() {
  fn counter(ref base) {
    source extra := 0
    base + extra
  }
  source n := 1
  <p>{counter(n)}</p>
}
```

```rx after
export default component App() {
  fn counter(ref base) {
    source extra := 0
    base + extra
  }
  source n := 1
  c = counter(n)
  <p>{c}</p>
}
```

### RELEASE_AS_UPDATER

`stop := start()` stores what `start()` answers, and `start` answers a release. A write that is given a function
treats it as an updater, so it calls the release at once with the current value, and `stop` keeps what that
returns, which is nothing. Keep the release in a local and store a function that calls it.

```rx before
-- module: ./bus.d.rx
export fn listen(run: handler () => void): cleanup () => void
-- main
import { listen } from "./bus.js"
export default component App() {
  source hits := 0
  source stop := () => {}
  <button onClick={() => { stop := listen(() => { hits := h => h + 1 }) }}>{hits}</button>
}
```

```rx after
-- module: ./bus.d.rx
export fn listen(run: handler () => void): cleanup () => void
-- main
import { listen } from "./bus.js"
export default component App() {
  source hits := 0
  source stop := () => {}
  <button onClick={() => { let release = listen(() => { hits := h => h + 1 }); stop := () => release }}>{hits}</button>
}
```

### PROP_AFTER_AWAIT

A run of a component read data of its props after one of its own `await`s. By then the parent may have
given the component another entity, or closed it, and the work would go on with the wrong one. For example, a
draft checked for note 1 could be saved as note 2's. Take the value before the `await`. A callback the parent
gives (`props.onSaved(…)`) can still be called after it: that is the parent's to answer. If you mean the value
as it is at that moment, write `peek(props.…)`, which may be nothing once the component is gone.

The same holds when the props are reached another way. `let p = props` before the wait, then `p.note.id` after
it, is the same read. So is `cur.id` inside `{if cur { … }}`: switching `cur` to another note keeps that region
open, so `cur` follows to the new note. A closure handed on to run later can have the same problem: a timer's
callback, a debounced save, a listener. It is refused when it reads the props, or a narrowed name, beside
something the run took as it made the closure. In `let d = draft; later(() => { save(props.note.id, d) })`, `d`
is note 1's draft, while `props.note.id` is read when the timer fires, by which time it may be note 2's. Take
the id with the draft (`let id = props.note.id`). A closure that reads only the props, or a listener that is
meant to see the current note, is not refused.

A debounced call runs once, after the last call in its window, with the arguments of that call: pass the id
as an argument (`saveLater(props.note.id, draft)`) rather than reading it inside. A key (`<Editor
key={note.id} note={note} />`, or `{for id in [note.id] { … }}`) gives each note its own editor and its own
sources (RG-2a, RG-2e), but it does not stop a closure that outlives that editor: a timer it set still fires, and
`props.note` there is whatever the parent's `note` is by then. Keyed or not, take the id with the draft.

```rx before
-- module: ./api.d.rx
export fn check(text: string): Promise<string>
export fn save(id: number, text: string): Promise<void>
-- main
import { check, save } from "./api.js"
component Editor(props: { id: number }) {
  source draft := ""
  action send() {
    let ok = await check(draft) catch (e) => ""
    await save(props.id, ok) catch (e) => {}
  }
  <button onClick={() => { send() }}>{draft}</button>
}
export default component App() {
  source id := 1
  <Editor id={id} />
}
```

```rx after
-- module: ./api.d.rx
export fn check(text: string): Promise<string>
export fn save(id: number, text: string): Promise<void>
-- main
import { check, save } from "./api.js"
component Editor(props: { id: number }) {
  source draft := ""
  action send() {
    let id = props.id
    let ok = await check(draft) catch (e) => ""
    await save(id, ok) catch (e) => {}
  }
  <button onClick={() => { send() }}>{draft}</button>
}
export default component App() {
  source id := 1
  <Editor id={id} />
}
```

### EXPIRED_EVENT_FIELD

RX captures the element on entry for direct reads through an event parameter
or simple alias, including in a closure. Its fields can still change. Events
from another window, such as an iframe's, are captured the same way.
`preventDefault()`, `stopPropagation()` and `stopImmediatePropagation()` do
nothing after an `await`. By then the browser has already acted on the event,
for example by submitting the form or following the link. Call them before the
first `await`. If the answer decides, prevent the default first, then do that
part yourself.
The browser supplies `currentTarget` during event dispatch. A callback scheduled to run later
can lose it. Read the field in the event handler and pass the value to the scheduled callback.
Stable fields such as `key` and `type` can still be read later.

```rx before
-- module: ./schedule.d.rx
export pure fn defer(run: handler (...args: any[]) => void) instantiates
-- main
import { defer } from "./schedule.js"
export default component App() {
  source text := ""
  send = defer(e => { text := e.currentTarget.value })
  <input onInput={e => { send(e) }} />
}
```

```rx after
-- module: ./schedule.d.rx
export pure fn defer(run: handler (...args: any[]) => void) instantiates
-- main
import { defer } from "./schedule.js"
export default component App() {
  source text := ""
  send = defer(value => { text := value })
  <input onInput={e => { send(e.currentTarget.value) }} />
}
```

### REGION_ESCAPE

A closure that captures something from a region that ends sooner (a `for` row, an `if` branch) is stored where it
outlives that region (O-3). Keep the state at the level that stores the closure, or pass the value rather than a
closure over it.

The store may be one step away (O-4a): a closure passed to an action, a fn or an instance's action that keeps its
argument (stores it, or passes it to what does), in this module or an imported one, or a closure a component passes to
a prop whose function keeps it. The message then names the call: `register(…): the closure passed captures hits …`.
It may also be two steps away (O-4b): a relay that calls one parameter with another (`relay(send, read) { send(read) }`)
hands the closure to the receiver the call supplies. The message names both: `relay(…): relay calls register with a
closure that captures hits …`. Imported relays carry this in their signature (`relays([[0,0,1]])`); a JS host says it
with `relays(send(read))` in its `.d.rx`, as it says `keeps(read)` for a parameter it stores. A relay may call a field of
what it is given (`pack(o, read) { o.send(read) }`), or a list method may hand a closure to each item
(`[register].forEach(f => { f(() => hits) })`): every function the argument holds is then taken as the receiver.

```rx before
export default component App() {
  source handlers := []
  source rows := [1, 2]
  <ul>{for r in rows {
    source hits := 0
    <li onClick={() => { handlers := [...handlers, () => hits] }}>{hits}</li>
  }}</ul>
}
```

```rx after
export default component App() {
  source seen := []
  source rows := [1, 2]
  <ul>{for r in rows {
    source hits := 0
    <li onClick={() => { seen := [...seen, hits] }}>{hits}</li>
  }}</ul>
}
```

If a JavaScript registry stores a callback beyond the call, declare
`export fn register(read: () => number): void keeps(read)` in its JS
declaration file. For a function that accepts several callbacks, name
only those it retains. For example, `keeps(onOpen, onClose)` lets the
checker track both callbacks through local wrappers.

### UNSTABLE_LIST_IDENTITY

A `for` can receive fresh records when an equation recomputes or a source is replaced. This can restart
row state and effects (ST-4b). Choose a unique, stable field and declare it on the collection,
as in `source rows key id := …` or `rows key id = …`.

```rx before
export default component App() {
  source rows := [{ id: 1, name: "a" }, { id: 2, name: "b" }]
  view = map(rows, fn(r) => { id: r.id, name: r.name + "!" })
  {for r in view {
    effect (r.name) { log(r.id, $0) }
    <p>{r.name}</p>
  }}
}
```

```rx after
export default component App() {
  source rows := [{ id: 1, name: "a" }, { id: 2, name: "b" }]
  view key id = map(rows, fn(r) => { id: r.id, name: r.name + "!" })
  {for r in view {
    effect (r.name) { log(r.id, $0) }
    <p>{r.name}</p>
  }}
}
```

### CONTEXT_NOT_FOUND

`use x` reads the nearest provision of context `x` above the region, and some path that renders it has none (RG-7b).
Provide it above the component (`provide x = …`), or give the context a default (`context x: T = v`).

```rx before
context room: number
component Room(props: { id: number }) {
  <p>{(use room) == props.id ? "*" : "-"}</p>
}
export default component App() {
  <Room id={1} />
}
```

```rx after
context room: number
component Room(props: { id: number }) {
  <p>{(use room) == props.id ? "*" : "-"}</p>
}
export default component App() {
  provide room = 1
  <Room id={1} />
}
```

A UI kit's compound parts read their root's context (`<Dialog.Trigger>` needs `<Dialog>` above it): their `.d.rx`
says so, `uses(dialog)` on each part and `provides(dialog)` on the root (MO-11q, MO-12), and `rx-declare` drafts both
by rendering each part alone and inside its root.

```rx before
-- module: ./kit.d.rx
export context dialog
export component Dialog(props: { children?: View }) provides(dialog)
export component Dialog.Trigger(props: { children?: View }) uses(dialog)
-- main
import { Dialog } from "./kit.js"
export default component App() {
  <Dialog.Trigger>open</Dialog.Trigger>
}
```

```rx after
-- module: ./kit.d.rx
export context dialog
export component Dialog(props: { children?: View }) provides(dialog)
export component Dialog.Trigger(props: { children?: View }) uses(dialog)
-- main
import { Dialog } from "./kit.js"
export default component App() {
  <Dialog><Dialog.Trigger>open</Dialog.Trigger></Dialog>
}
```

A hook that takes its instance as an argument reads the context only without one: its declaration says
`uses(client unless queryClient)`, or `uses(router unless opts.router)` for a field of its options (MO-12e). Pass the
instance instead of rendering the provider: a value, an equation naming one, a record literal whose last write of the
field is one, or a props field the component's type requires and types as never nothing (`router: Router`, not
`router?: Router`, `Router | undefined` or `any`). Nothing, `undefined`, a field left out, a spread after the field, a
conditional that may leave it out, and a call or value whose declared type admits `undefined` still need the provider.

### CONTEXT_AS_VALUE

A context is read with `use`, which gives the nearest provision (RG-7): `{use theme}`, not `{theme}`.

```rx before
context theme: string = "light"
export default component App() {
  <b>{theme}</b>
}
```

```rx after
context theme: string = "light"
export default component App() {
  <b>{use theme}</b>
}
```

### NOT_A_CONTEXT

`provide` and `use` name a `context` declaration (RG-7). Declare one, `context picked: number`, and provide it.

```rx before
export default component App() {
  source picked := 1
  provide picked = 2
  <b>{picked}</b>
}
```

```rx after
context picked: number
export default component App() {
  provide picked = 2
  <b>{use picked}</b>
}
```

### SOURCE_CONTEXT

A context is read-only beneath its provision (O-4); `context x: source T` was withdrawn (RG-7c, 2026-10-31). Provide the
value and the writes you allow, as actions: `context picked: { current: number; set: (v: number) => void }`.

```rx before
context picked: source number
export default component App() {
  source n := 1
  provide picked = n
  <b>{use picked}</b>
}
```

```rx after
context picked: { current: number; set: (v: number) => void }
export default component App() {
  source n := 1
  action set(v: number) { n := v }
  provide picked = { current: n, set: set }
  <b>{(use picked).current}</b>
}
```

## Modules

### TOP_LEVEL_MARKUP

A module is declarations (MO-1c). The app's view is a component: `export default component App() { … }`.

```rx before
source n := 1
<p>{n}</p>
```

```rx after
source n := 1
export default component App() {
  <p>{n}</p>
}
```

### SHADOWED_IMPORT

A local declaration has the name of an import (MO-1d). Rename one: `import { initials as initialsOf } from "./util.rx"`.

```rx before
-- module: ./util.rx
export fn initials(name) => name.slice(0, 1)
-- main
import { initials } from "./util.rx"
export default component App() {
  source initials := "AB"
  <p>{initials(initials)}</p>
}
```

```rx after
-- module: ./util.rx
export fn initials(name) => name.slice(0, 1)
-- main
import { initials as initialsOf } from "./util.rx"
export default component App() {
  source initials := "AB"
  <p>{initialsOf(initials)}</p>
}
```

### NOT_EXPORTED

The module, or its `.d.rx` declaration file, does not export that name (MO-6, MO-8). Check the spelling, or declare the
export. A generated draft (MO-8l) covers what the app imported when it was made: a package's draft is redone by the next
build, and a draft `rx-declare` wrote is redone by running the command the message names again
(`rx-declare ./api.js --out api.d.rx`). Removing its `//@ generated` line is not the fix: that makes every row of the
draft a reviewed decision.

```rx before
-- module: ./util.rx
export fn initials(name) => name.slice(0, 1)
-- main
import { initial } from "./util.rx"
export default component App() {
  <p>{initial("Ann")}</p>
}
```

```rx after
-- module: ./util.rx
export fn initials(name) => name.slice(0, 1)
-- main
import { initials } from "./util.rx"
export default component App() {
  <p>{initials("Ann")}</p>
}
```

### MODULE_NOT_FOUND

No file at that import path (MO-6). `.rx` modules are imported with their extension, `"./ui.rx"`; JavaScript modules
without it.

```rx before
-- module: ./util.rx
export fn initials(name) => name.slice(0, 1)
-- main
import { initials } from "./utils.rx"
export default component App() {
  <p>{initials("Ann")}</p>
}
```

```rx after
-- module: ./util.rx
export fn initials(name) => name.slice(0, 1)
-- main
import { initials } from "./util.rx"
export default component App() {
  <p>{initials("Ann")}</p>
}
```

### MODULE_CYCLE

The runtime imports or re-exports form a cycle (MO-5). If an edge only supplies types, use
`import type { T }` or `export type { T }` for that edge. Otherwise move shared declarations into a third module.

```rx before
-- module: ./a.rx
import { b } from "./b.rx"
export source n := 1
export a = b + 1
-- module: ./b.rx
import { n } from "./a.rx"
export b = n * 2
-- main
import { a } from "./a.rx"
export default component App() {
  <p>{a}</p>
}
```

```rx after
-- module: ./n.rx
export source n := 1
-- module: ./a.rx
import { n } from "./n.rx"
import { b } from "./b.rx"
export a = b + 1
-- module: ./b.rx
import { n } from "./n.rx"
export b = n * 2
-- main
import { a } from "./a.rx"
export default component App() {
  <p>{a}</p>
}
```

### IMPORT_ROW_MISMATCH

An import restates what its source already declares (MO-4, MO-8, SF-5): `pure` on a function that is io, `fails(…)` on
an `.rx` module (its rows are its signature's), or `server` / `client` on a name its `.d.rx` declares otherwise. Drop
the annotation on the import and let the declaration say it.

```rx before
-- module: ./store.rx
export source selected := 1
export action select(id: number) { selected := id }
-- main
import pure { select } from "./store.rx"
export default component App() {
  <button onClick={() => { select(2) }}>pick</button>
}
```

```rx after
-- module: ./store.rx
export source selected := 1
export action select(id: number) { selected := id }
-- main
import { select } from "./store.rx"
export default component App() {
  <button onClick={() => { select(2) }}>pick</button>
}
```

### DRAFT_UNDECIDED

A package with no declaration of its own gets a draft from its TypeScript types (MO-8l, `node_modules/.rx-types/`),
and what the types cannot show the draft leaves undecided, read the cautious way: every fn io, no callback `handler`,
every parameter a value, a component it is given rendered under a root of its own. A call refused only because of such
a default — `IO_IN_REACTIVE` for `useThing()` in a component body, `REACTIVE_WRITE_IN_OWNED_SCOPE` for a closure given
to it, `SNAPSHOT_ARGUMENT`, or a failure or a context that escapes a component only the draft's fn renders — is refused,
as it would be for the same declaration written by you, and the message adds the question to decide and where.

Decide it in a declaration of your own, `rx-types/<package>.d.rx` (or, for the app's own JS, the draft beside it with
its `//@ generated` line removed): `pure fn` if calling it writes nothing, `instantiates` if it makes something once
per caller (a client, a store, a form; left undecided, such a call is made again where the view computes, and a
hydrated page can then ask its server again), `handler (…) => …` for a callback called later, `ref` for a parameter it
reads again, `renders(…)` for where it shows what it is given. A declaration you wrote is checked as written, so the
refusal comes back if the decision is the cautious one.

A project that must run before those decisions are made can say so: `"reactivescript": { "drafts": "advice" }` in its
`package.json` (or `rxc check --drafts=advice`). Each such refusal is then this advice, which quotes the refusal, the
question and the file that chose the policy; the Vite plugin prints each one and `rxc check` counts them. A refusal
with a ground the draft cannot change (a write in a view, a value that changes given to a setup call) stays an error
under either policy. Strict declarations (MO-8j) refuse every row of a generated draft (`UNDECIDED_ROW`). Solid's dev
build still reports at run time what the advice leaves open (a write in owned scope, an action called while a view
computes).

```rx advice
-- module: ./package.json
{ "reactivescript": { "drafts": "advice" } }
-- module: ./node_modules/.rx-types/@demo/shell.d.rx
//@ generated from @demo/shell's types (MO-8l)
export fn label(text: string): string
-- main
import { label } from "@demo/shell"
export default component App() {
  source name := "Ann"
  shown = label(name)
  <p>{shown}</p>
}
```

```rx after
-- module: ./rx-types/@demo/shell.d.rx
export pure fn label(text: string): string
-- main
import { label } from "@demo/shell"
export default component App() {
  source name := "Ann"
  shown = label(name)
  <p>{shown}</p>
}
```

## Server functions

### SERVER_CAPTURE

A server function runs in its own request on the server, so it cannot read the client's state: a module source, a
context (`use`), `refresh`, `affects`, `action { … }` (SF-3). Pass what it needs as an argument, and do the client's
part in the action that awaited the call.

```rx before
source n := 1
server fn f() { return n }
x = await f() catch (e) => 0
export default component App() {
  <p>{x}</p>
}
```

```rx after
source n := 1
server fn f(v: number) { return v }
x = await f(n) catch (e) => 0
export default component App() {
  <p>{x}</p>
}
```

### SERVER_WRITE

A server function cannot write client state (SF-4). Return the value and write it in the action that awaited the call:
`let r = await save(x); status := r`.

```rx before
source status := ""
server fn save(x) { status := "saved"; return x }
export default component App() {
  <p>{status}</p>
}
```

```rx after
source status := ""
server fn save(x) { return x }
action go() {
  let r = await save("saved") catch (e) => "failed"
  status := r
}
export default component App() {
  <button onClick={() => { go() }}>{status}</button>
}
```

### SERVER_ONLY

A `server` JS import is not in the client bundle (SF-5a). Call it in a `server fn` body and await that from the client.

```rx before
-- module: ./api.d.rx
export server pure fn findUser(id: number)
-- main
import { findUser } from "./api"
export default component App() {
  user = await findUser(1) catch (e) => null
  <p>{user}</p>
}
```

```rx after
-- module: ./api.d.rx
export server pure fn findUser(id: number)
-- main
import { findUser } from "./api"
server fn loadUser(id) {
  let u = await findUser(id)
  return { name: u.name }
}
export default component App() {
  user = await loadUser(1) catch (e) => null
  <p>{user}</p>
}
```

### SERVER_IMPORT

Advice: the program compiles. Only server functions use this import, and nothing says that it is the server's (SF-5e). Its
module is then in the files every visitor gets, with any password or query written in it. `import server` keeps it out, and
the compiler refuses a later use of it on the page.

```rx advice
-- module: ./db.d.rx
export pure fn readUser(id: number): Promise<{ name: string }>
-- main
import pure { readUser } from "./db.js"
server fn load(id: number) { return await readUser(id) }
export default component App() {
  user = await load(1) catch (e) => null
  <p>{user == null ? "" : user.name}</p>
}
```

```rx after
-- module: ./db.d.rx
export pure fn readUser(id: number): Promise<{ name: string }>
-- main
import server pure { readUser } from "./db.js"
server fn load(id: number) { return await readUser(id) }
export default component App() {
  user = await load(1) catch (e) => null
  <p>{user == null ? "" : user.name}</p>
}
```

### CLIENT_IN_SERVER

A `client` JS import (the browser's API) is called in a server function's body, which runs on the server (SF-5c). Call
it from the client and pass the value as an argument.

```rx before
-- module: ./api.d.rx
export client pure fn viewport()
-- main
import { viewport } from "./api"
server fn size() { return viewport() }
export default component App() {
  n = await size() catch (e) => 0
  <p>{n}</p>
}
```

```rx after
-- module: ./api.d.rx
export client pure fn viewport()
-- main
import { viewport } from "./api"
server fn size(w: number) { return w * 2 }
export default component App() {
  width = await viewport() -> 0
  n = await size(width) catch (e) => 0
  {errored fallback(e) { <p>error</p> } { <p>{n}</p> }}
}
```

### CLIENT_NOT_AWAITED

In reactive scope a `client` JS function is a client question, asked once the browser has the page (SV-7b), so it is
awaited: `width = await viewport() -> 0`.

```rx before
-- module: ./api.d.rx
export client pure fn viewport()
-- main
import { viewport } from "./api"
export default component App() {
  width = viewport()
  <p>{width}</p>
}
```

```rx after
-- module: ./api.d.rx
export client pure fn viewport()
-- main
import { viewport } from "./api"
export default component App() {
  width = await viewport() -> 0
  {errored fallback(e) { <p>error</p> } { <p>{width}</p> }}
}
```

### CLIENT_QUESTION_UNHELD

The server never asks a client question, so the page needs a `loading` region above the reader, or a first paint on
the await, `await viewport() -> 0` (SV-7b).

```rx before
-- module: ./api.d.rx
export client pure fn viewport()
-- main
import { viewport } from "./api"
export default component App() {
  width = await viewport() catch (e) => 0
  <p>{width}</p>
}
```

```rx after
-- module: ./api.d.rx
export client pure fn viewport()
-- main
import { viewport } from "./api"
export default component App() {
  width = await viewport() catch (e) => 0
  {loading fallback { <p>measuring</p> } { <p>{width}</p> }}
}
```

## Markup and styles

### CONTENT_MODEL

The browser's HTML parser rewrites some nestings (a `<tr>` outside a table, a `<div>` inside a `<p>`), so the page the
server sends is not the tree the client builds and hydration fails (SV-7d). Nest the elements the way HTML allows.

```rx before
export default component App() {
  <p><div>x</div></p>
}
```

```rx after
export default component App() {
  <div><p>x</p></div>
}
```

### STYLE_PLACEMENT

A view has one `<style>`, at the top level of the component's view: it scopes the whole view, branches and loops
included (CSS-1). Move it there.

```rx before
export default component App() {
  <div><style>p { color: red }</style><p>x</p></div>
}
```

```rx after
export default component App() {
  <style>p { color: red }</style>
  <div><p>x</p></div>
}
```

### STYLE_EXPRESSION

A `<style>` holds CSS as written (CSS-1). JSX's braces and backquotes may stand around it, `<style>{`…`}</style>`, but
nothing in it is computed. For a value that changes, set a custom property on the element and read it in the rule.

```rx before
export default component App() {
  source tone := "red"
  <style>{`p { color: ${tone} }`}</style>
  <p>x</p>
}
```

```rx after
export default component App() {
  source tone := "red"
  <style>p { color: var(--tone) }</style>
  <p style={{ "--tone": tone }}>x</p>
}
```

## Types (`rx-tsc`, the editor)

These come from the TypeScript layer, which checks the program's projection (13).

### MISSING_AWAIT

An equation's value is a promise or a stream, which Solid would consume as a value (R-1a, TY-5b). Write `await e`, or
`await* e` for a stream.

### WIRE_VALUE

A server function's result or parameter is not data: a function or a class instance does not cross the wire (SF). Return
plain data.

### DECLARATION_MISMATCH

`rx-tsc` checks each `.d.rx` against its JS module's real TypeScript types (TY-6): the declaration says something the
module doesn't do. Fix the declaration so the real export fits it: drop a `ref` the function doesn't take, correct a
prop or parameter type, or remove an export the module doesn't have. A module with no types needs a `.d.ts` beside it
(a re-export of the package's is enough) for its declaration to be checked; without one, a full `.d.rx` supplies its types.

An overlay (`...` or a bare type export) requires original types. Run `rx-verify --types lib.d.rx` to check them
without running JS. If the message identifies an overload and a parameter, check the parameter position against
every overload in the named type file. Split incompatible calling conventions into separately named wrappers.

```d.rx before
// lib.d.rx, beside lib.js whose lib.d.ts says: export declare function twice(n: number): number
export pure fn twice(n: string): number
```

```d.rx after
export pure fn twice(n: number): number
```

### VIEW_FN_EXPECTED

The component's declaration types `children` as a function giving a `View` (a render prop): it calls its children for
each thing it renders, so they are written as a view lambda, its only child (MO-11k).

```rx before
-- module: ./list.d.rx
export component VirtualList(props: { items: any[]; children: (row: any, i: number) => View })
-- main
import { VirtualList } from "./list.js"
export default component App() {
  rows = ["a", "b"]
  <VirtualList items={rows}><p>row</p></VirtualList>
}
```

```rx after
-- module: ./list.d.rx
export component VirtualList(props: { items: any[]; children: (row: any, i: number) => View })
-- main
import { VirtualList } from "./list.js"
export default component App() {
  rows = ["a", "b"]
  <VirtualList items={rows}>{view (row, i) { <p>{row} #{i}</p> }}</VirtualList>
}
```

### VIEW_FN_MISPLACED

A `view (…) { … }` is a render prop: the only child of a JS component whose declaration types `children` as a function
giving a `View`. Anywhere else, write the markup itself, or a `for` over the list (MO-11k).

```rx before
export default component App() {
  xs = ["a", "b"]
  <ul>{view (x) { <li>{x}</li> }}</ul>
}
```

```rx after
export default component App() {
  xs = ["a", "b"]
  <ul>{for x in xs { <li>{x}</li> }}</ul>
}
```

### DECLARATION_VERSION

The `.d.rx` is pinned (`//@ for <package> <range>`) to versions of its package that are not the one installed (MO-8f).
Its rows were written for another version: check them against this one (the package's changelog, its `.d.ts`), fix
what changed, then update the pin.

```d.rx before
//@ for @solidjs/router ^1.9.0
export pure fn useParams(): any uses(router)
```

```d.rx after
//@ for @solidjs/router ^2.0.0
export pure fn useParams(): any uses(router)
```

### UNVERIFIED_ROW

`rx-tsc --rx-strict` and `rx-audit --strict` check the JS assumptions of
the application, including its dependencies. For an `import pure` with no declaration or only a draft IO default,
remove the claim or supply a declaration with evidence. For a declaration
with missing or stale evidence, run `rx-verify --record lib.d.rx` with a
probe beside it and review the result. A row explicitly marked `trusted`
is accepted by strict type checking and flagged by strict audit for review.
For a native package, inspect its JS and the [package trust list](packages.md#reviewing-javascript-dependencies).
Accepting a barrel leaves its dependencies subject to their own checks.

```d.rx before
export pure fn useParams(): any uses(router)
```

```d.rx after
export pure fn useParams(): any uses(router) trusted
```


### UNDECIDED_ROW

Reported only in strict mode (`rx-tsc --rx-strict`; MO-8j, MO-8l). The row belongs to a generated draft — a file under
`node_modules/.rx-types/`, or one whose first line is `//@ generated` (as `rx-declare` writes it) — or an open
`// TODO name: …` line names it. What a draft leaves undecided (io, `handler`, `instantiates`, `ref`, `renders`) is not a
fact a run can check, so neither a `rx-verify` record, a static proof nor `trusted` answers it. Decide the row in a
declaration of your own (for a package, `rx-types/<package>.d.rx`; for the app's own JS, the draft with its
`//@ generated` line and the decided `// TODO` lines removed), then verify it.

```d.rx before
//@ generated ./api.js (rx-declare): drafted from ./api.js's TypeScript types. Not reviewed: decide each TODO, then remove this line (MO-8l)
// TODO makeClient: instantiates (made once per caller)?
export fn makeClient(base: string): Client trusted
```

```d.rx after
export instantiates fn makeClient(base: string): Client trusted
```


### KEY_MISSES_INPUT

A library caches what a callback computes under a key the program passes beside it, and its declaration says which is
which: `key T` on what identifies the work, `keyed` before the function type of the work (MO-10l). The work reads
an input the key does not, so what was computed for one value of that input is answered for another: the page shows
the first item for every id. Read the input in the key too.

```rx before
-- module: ./memo.d.rx
export pure fn remember(id: key unknown, load: keyed () => number): number
-- main
import { remember } from "./memo.js"
component Row(props: { id: number }) {
  doubled = remember("row", () => props.id * 2)
  <p>{doubled}</p>
}
export default component App() {
  source n := 1
  <Row id={n} />
}
```

```rx after
-- module: ./memo.d.rx
export pure fn remember(id: key unknown, load: keyed () => number): number
-- main
import { remember } from "./memo.js"
component Row(props: { id: number }) {
  doubled = remember(["row", props.id], () => props.id * 2)
  <p>{doubled}</p>
}
export default component App() {
  source n := 1
  <Row id={n} />
}
```

### CONTRACT_WORD_UNREAD

A native `fn` writes `key`, `keyed`, `tracked` or `handler` where its signature is not read: inside a nested record, on
a function type's parameter, in a type argument or on a union member (MO-10m). The word would be left out of the `.d.ts`
and mean nothing, so a reader would trust a contract that does not hold. Put the word right after the parameter's `:` or
after the `:` of a field of its record, and give a nested callback a top-level field of its own.
`cleanup` is read only on a function's result: `(): cleanup () => void`, or `(): (cleanup () => void) | undefined`
for a call that may set up nothing. Inside a `Promise<…>`, a record's field, a tuple or a parameter, RX would never
register the release. Move the word to the call that answers the release, or drop it and keep the release yourself.

```rx before
fn useNested(ref o: { inner: { save: handler (v: number) => void } }) {
  { run: () => o.inner.save(1) }
}
export default component App() {
  m = useNested({ inner: { save: (v: number) => {} } })
  <button onClick={() => { m.run() }}>go</button>
}
```

```rx after
fn useNested(ref o: { save: handler (v: number) => void }) {
  { run: () => o.save(1) }
}
export default component App() {
  m = useNested({ save: (v: number) => {} })
  <button onClick={() => { m.run() }}>go</button>
}
```

### HANDLER_NOT_PROVEN

A native `fn` writes `handler` on a parameter, or on a field of a record parameter, to say it calls that callback only
outside any computation (from an action), so a caller's closure there may write (MO-10g). The fn's own body calls it
inside a computation (an equation, a helper an equation calls, or a host position that runs it while computing), so a
write there would run in tracked scope. The word is refused, at the fn and for every importer: callers are checked as
without it. Call the callback from an action, or drop the word.

```rx before
fn useDone(ref options: { onDone?: handler (s: string) => void }) {
  x = options.onDone ? options.onDone("now") : undefined
  { x }
}
export default component App() {
  m = useDone({ onDone: (s: string) => undefined })
  <p>{m.x}</p>
}
```

```rx after
fn useDone(ref options: { onDone?: handler (s: string) => void }) {
  action finish() {
    let o: any = options
    if (o.onDone) { o.onDone("now") }
  }
  { finish }
}
export default component App() {
  source done := 0
  m = useDone({ onDone: (s: string) => { done := done + 1 } })
  <button onClick={() => { m.finish() }}>{done}</button>
}
```

### KEYED_WITHOUT_KEY

A native `fn` marks a parameter or field `keyed` (work cached under a key), but no parameter or field is marked `key`,
so nothing says what the work's inputs must be read in (MO-10l). Mark what identifies the work `key`.

```rx before
fn remember(ref options: { id: readonly unknown[]; load: keyed () => number }) {
  { v: options.load() }
}
export default component App() {
  r = remember({ id: ["a"], load: () => 1 })
  <p>{r.v}</p>
}
```

```rx after
fn remember(ref options: { id: key readonly unknown[]; load: keyed () => number }) {
  { v: options.load() }
}
export default component App() {
  r = remember({ id: ["a"], load: () => 1 })
  <p>{r.v}</p>
}
```
