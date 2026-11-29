# S-mutation-rows — what JavaScript hands out of a list is still the state's row

Rules: W-1a, W-6.

From the second final review (N5, at 2ef09512). W-1a followed a turn of a loop and nothing else JavaScript hands a row
out through: `todos.forEach((t) => { t.tags.push("x") })`, `todos.find(…)`, a loop over `todos.filter(…)`, a shallow
copy written back (`let copy = [...todos]; copy[0].tags.push("x"); todos := copy`) were accepted, and each lost the
write on all four runners. The rows a built-in hands out are the state's own: what an Array's calling method hands
its callback, what `find`, `findLast` and `at` answer, and the items of what `filter`, `slice`, `concat`, `flat`,
`toSorted`, `toReversed`, `toSpliced`, `with`, a spread, `Array.from`, `Object.values` and `Object.entries` answer —
the list is new, its rows are not. And a path of a source that nothing says the shape of (no type, a first value that
JavaScript answered) is refused an Array's mutating methods, as a list is.

The program is the written forms: an updater of the row's path, a new list from an updater of the source, and a copy
that copies what it changes.

## Modules

```rx
-- module: ./lib.d.rx
export pure fn makeRouter(): any instantiates
export pure fn makeQueue(): { push: (n: number) => void; size: number }
```

## Program

```rx
export default component App() {
  source todos := [{ id: 1, tags: ["a"] }, { id: 2, tags: ["b"] }]
  action tag(id: number, x: string) { let i = todos.findIndex((t) => t.id == id); todos[i].tags := v => [...v, x] }
  action tagAll(x: string) { todos := ts => ts.map((t) => ({ id: t.id, tags: [...t.tags, x] })) }
  action copyBack(x: string) { let copy = todos.map((t) => ({ id: t.id, tags: [...t.tags] })); copy[0].tags.push(x); todos := copy }
  <p>{todos.map((t) => t.tags.join("")).join(" ")}</p>
}
```

## Frames

| instant | action                  | frame        |
| ------- | ----------------------- | ------------ |
| 0       | mount                   | `a b`        |
| 1       | handler `tag(2, "c")`   | `a bc`       |
| 2       | handler `tagAll("x")`   | `ax bcx`     |
| 3       | handler `copyBack("y")` | `axy bcx`    |

## Rejected variants

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source todos := [{ id: 1, tags: ["a"] }]
  <button onClick={() => { todos.forEach((t) => { t.tags.push("x") }) }}>{todos[0].tags.length}</button>
}
```

A row handed to a callback.

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source todos := [{ id: 1, tags: ["a"] }]
  <button onClick={() => { let t = todos.find((r) => r.id == 1); if (t) { t.tags.push("x") } }}>{todos[0].tags.length}</button>
}
```

A row found.

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source todos := [{ id: 1, tags: ["a"] }]
  <button onClick={() => { for (const t of todos.filter((r) => r.id > 0)) { t.tags.push("x") } }}>{todos[0].tags.length}</button>
}
```

A turn of a loop over a filtered list.

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source todos := [{ id: 1, tags: ["a"] }]
  <button onClick={() => { todos.at(-1)?.tags.push("x") }}>{todos[0].tags.length}</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source byId := { a: { tags: ["a"] } }
  <button onClick={() => { for (const t of Object.values(byId)) { t.tags.push("x") } }}>{byId.a.tags.length}</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source todos := [{ id: 1, tags: ["a"] }]
  <button onClick={() => { Array.from(todos)[0].tags.push("x") }}>{todos[0].tags.length}</button>
}
```

`at`, `Object.values`, `Array.from`: each hands the rows out.

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source todos := [{ id: 1, tags: ["a"] }]
  <button onClick={() => { let copy = [...todos]; copy[0].tags.push("x"); todos := copy }}>{todos[0].tags.length}</button>
}
```

"Copy, change, write back" with a shallow copy: the list is new, the row is the source's, and the write is of a list
whose rows are the ones it has — nothing is told.

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source todos := [{ id: 1, tags: ["a"] }]
  <button onClick={() => { let copy = todos.map((t) => ({ ...t })); copy[0].tags.push("x"); todos := copy }}>{todos[0].tags.length}</button>
}
```

A record spread from a row holds the row's lists.

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source todos := [{ id: 1, tags: ["a"] }]
  shown = todos.map((t) => t.tags.sort())
  <p>{shown.length}</p>
}
```

In reactive scope too: the callback's row is the source's.

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source todos := [{ id: 1, tags: ["a"] }]
  <button onClick={() => { todos.reduce((n, t) => n + t.tags.push("x"), 0) }}>{todos[0].tags.length}</button>
}
```

`reduce`'s second parameter is the row.

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source cfg := JSON.parse("{\"a\":[1]}")
  <button onClick={() => { cfg.a.push(2) }}>{cfg.a.length}</button>
}
```

Nothing says what `cfg.a` is: `JSON.parse` answers `any`.

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source cfg: any := { a: [1] }
  <button onClick={() => { cfg.a.push(2) }}>{cfg.a.length}</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source user = await fetch("user")
  {errored fallback(e) { <p>failed</p> } { {loading fallback { <p>…</p> } { <button onClick={() => { user.tags.push("x") }}>{user.name}</button> }} }}
}
```

A type that says `any`, and an answer that is awaited.

```rx
-- accept
import pure { makeRouter, makeQueue } from "./lib"
type Queue = { push: (n: number) => void; size: number }
export default component App() {
  source xs := [3, 1, 2]
  source todos := [{ id: 1, tags: ["a"] }]
  source queue: Queue := makeQueue()
  router = makeRouter()
  a = [...xs].sort()
  b = xs.slice().sort()
  c = xs.filter((x) => x > 0).sort()
  e = Array.from(xs).reverse()
  f = xs.map((x) => x * 2).reverse()
  <button onClick={() => {
    let copy = [...xs]; copy.sort(); copy.push(9); xs := copy
    let deep = JSON.parse(JSON.stringify(todos)); deep[0].tags.push("x"); todos := deep
    let own = [{ id: 1, tags: ["a"] }]; let t = own.find((r) => r.id == 1); if (t) { t.tags.push("x") }
    router.push("/a")
    queue.push(1)
  }}>{a.length}{b.length}{c.length}{e.length}{f.length}{todos.length}</button>
}
```

What the program made is its own to change: a copy of a list (not its rows), a deep copy, a list written out. A JS
object's `push` is its own method where an equation names it, and where a source's type says what it holds.
