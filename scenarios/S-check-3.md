# S-check-3 — a value is changed by a write; a handler is passed; what a call set up is undone

Rules: W-1a, SC-4, EF-5a, ST-4d; MO-10b (a method that answers nothing).

Four mistakes Solid lets through — it warns of some at run time, and is
silent on the rest — that the program text decides. The accepted program
does each of the four things the right way.

## Modules

```rx
-- module: ./keys.d.rx
// subscribes, and answers the function that unsubscribes
export fn onShortcut(key: string, run: handler () => void): () => void
// a paging primitive: what it answers is declared, so a method that answers nothing is known to be called for its effect
export pure fn createPager(): { page: number; next: () => void; count: () => number } instantiates
```

## Program

```rx
import { onShortcut, createPager } from "./keys.js"
component Sorted(props: { items: number[] }) {
  sorted = props.items.toSorted()
  <p>{sorted}</p>
}
export default component App() {
  source rows := [3, 1, 2]
  source hits := 0
  pager = createPager()
  labels key id = [{ id: 1, text: "a" }, { id: 2, text: "b" }]
  effect () {
    let stop = onShortcut("k", () => { hits := h => h + 1 })
    return () => { stop() }
  }
  action add() { rows := rs => [...rs, len(rs) + 1] }
  <Sorted items={rows} />
  <button onClick={add}>add</button>
  <button onClick={() => { pager.next() }}>{pager.count()} pages, {hits} hits</button>
  <ul>{for l in labels { <li>{l.text}</li> }}</ul>
}
```

## Rejected variants

A source's list pushed to: the view is never told (W-1a).

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [1]
  <button onClick={() => { rows.push(2) }}>{len(rows)}</button>
}
```

A prop's list sorted where the view computes: the parent's source is
reordered under it. A row of it, a local that names it, and the value a
functional write is given are the same list.

```rx
-- reject: MUTATION_IN_PLACE
component Sorted(props: { items: number[] }) {
  sorted = props.items.sort()
  <p>{sorted}</p>
}
export default component App() {
  source rows := [3, 1, 2]
  <Sorted items={rows} />
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [[1], [2]]
  <ul>{for r in rows { <li onClick={() => { r.push(0) }}>{len(r)}</li> }}</ul>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [3, 1, 2]
  <button onClick={() => { let xs = rows; xs.reverse() }}>{len(rows)}</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [3, 1, 2]
  <button onClick={() => { rows := rs => rs.reverse() }}>{len(rows)}</button>
}
```

What the code made itself is its own to change.

```rx
-- accept
export default component App() {
  source rows := [3, 1, 2]
  <button onClick={() => { let xs = [...rows]; xs.push(4); xs.sort(); rows := xs }}>{len(rows)}</button>
}
```

A handler is passed, not called (SC-4): the action would run while the
view computes, and the click would be handed what it answered.

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
export default component App() {
  source n := 0
  action bump() { n := n + 1 }
  <button onClick={bump()}>{n}</button>
}
```

```rx
-- reject: IO_IN_REACTIVE
import { createPager } from "./keys.js"
component Btn(props: { onPress: () => void }) { <button onClick={() => { props.onPress() }}>next</button> }
export default component App() {
  pager = createPager()
  <Btn onPress={true ? pager.next() : pager.next()} />
}
```

A method its declaration says answers nothing is called for what it
does: from a handler, not where the view computes (MO-10b).

```rx
-- reject: IO_IN_REACTIVE
import { createPager } from "./keys.js"
export default component App() {
  pager = createPager()
  <p>{pager.next()} {pager.count()}</p>
}
```

The function a subscription answers, dropped (EF-5a): as a statement, and
as a local nothing uses.

```rx
-- reject: DISPOSER_DROPPED
import { onShortcut } from "./keys.js"
export default component App() {
  source hits := 0
  effect () { onShortcut("k", () => { hits := h => h + 1 }) }
  <p>{hits}</p>
}
```

```rx
-- reject: DISPOSER_DROPPED
import { onShortcut } from "./keys.js"
export default component App() {
  source hits := 0
  <button onClick={() => { let stop = onShortcut("k", () => { hits := h => h + 1 }); hits := 0 }}>{hits}</button>
}
```

Two rows written with one key (ST-4d).

```rx
-- reject: DUPLICATE_KEY
export default component App() {
  labels key id = [{ id: 1, text: "a" }, { id: 1, text: "b" }]
  <ul>{for l in labels { <li>{l.text}</li> }}</ul>
}
```

```rx
-- reject: DUPLICATE_KEY
export default component App() {
  source labels key id := [{ id: "x", text: "a" }, { id: "y", text: "b" }, { id: "x", text: "c" }]
  <ul>{for l in labels { <li>{l.text}</li> }}</ul>
}
```

```rx
-- reject: DUPLICATE_KEY
export default component App() {
  source labels key id := [{ id: 1, text: "a" }]
  <button onClick={() => { labels := [{ id: 2, text: "a" }, { id: 2, text: "b" }] }}>reset</button>
  <ul>{for l in labels { <li>{l.text}</li> }}</ul>
}
```

Where the list is written, too (2026-11-22): the rows of a write, and

```rx
-- reject: DUPLICATE_KEY
export default component App() {
  source labels key id := [{ id: 1, text: "a" }]
  <button onClick={() => { labels := ls => [{ id: 9, text: "new" }, { id: 9, text: "newer" }, ...ls] }}>add</button>
  <ul>{for l in labels { <li>{l.text}</li> }}</ul>
}
```

the rows an updater answers. A written row whose key the list may already
hold (`[...ls, { id: 1 }]`) is not refused: what `ls` holds is the run's.

A literal method name has the same meaning in brackets. Taking a snapshot
changes when a value is read. It still refers to the same array.

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [3, 1, 2]
  <button onClick={() => { rows["reverse"]() }}>{len(rows)}</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [3, 1, 2]
  <button onClick={() => { let xs = peek(rows); xs.push(4) }}>{len(rows)}</button>
}
```

Either branch of a conditional can supply the original array.

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [3, 1, 2]
  source copy := false
  <button onClick={() => { let xs = copy ? [...rows] : rows; xs.sort() }}>{len(rows)}</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [3, 1, 2]
  <button onClick={() => { let xs = rows ?? []; xs.splice(0, 1) }}>{len(rows)}</button>
}
```

```rx
-- accept
export default component App() {
  source rows := [3, 1, 2]
  source copy := false
  <button onClick={() => { let xs = copy ? [...rows] : rows.slice(); xs["sort"](); rows := xs }}>{len(rows)}</button>
}
```

A loop and an immediate array callback both receive the actual rows.
The callback's array parameter is also the original collection.

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [[1], [2]]
  <button onClick={() => { for (const row of rows) { row.push(0) } }}>change</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [{ items: [1] }]
  <button onClick={() => { rows.forEach(row => { row.items.push(0) }) }}>change</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [1, 2]
  <button onClick={() => { rows.map((row, i, list) => list.splice(i, 1)) }}>change</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [[1], [2]]
  <button onClick={() => { rows.reduce((acc, row) => row.reverse(), []) }}>change</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [[1], [2]]
  <button onClick={() => { rows[0] := row => row.reverse() }}>change</button>
}
```

```rx
-- accept
export default component App() {
  source rows := [[1], [2]]
  <button onClick={() => { rows.forEach(row => { let copy = [...row]; copy.push(0) }); rows.reduce((acc, row) => { acc.push(row); return acc }, []) }}>copy</button>
}
```

A shallow copy owns its list but still shares its rows with the source.

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [[1], [2]]
  <button onClick={() => { let copy = rows.slice(); copy[0].push(3) }}>change</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [[1], [2]]
  <button onClick={() => { let copy = [...rows]; copy.forEach(row => { row.push(3) }) }}>change</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [[1], [2]]
  <button onClick={() => { let row = rows.at(0); row.push(3) }}>change</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [[1], [2]]
  <button onClick={() => { let row = rows.filter(x => true).find(x => true); row.push(3) }}>change</button>
}
```

```rx
-- accept
export default component App() {
  source rows := [[1], [2]]
  <button onClick={() => { let copy = rows.slice(); copy.push([3]); let row = [...copy[0]]; row.push(4) }}>copy</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source rows := [1, 2]
  <button onClick={() => { rows.push.call(rows, 3) }}>change</button>
}
```

`rows.push.call(copy, …)` changes the copy only, and is refused for how it
is written (R-io-5a): the method is called on the list itself.

```rx
-- reject: FUNCTION_ADAPTER
export default component App() {
  source rows := [1, 2]
  <button onClick={() => { let copy = [...rows]; rows.push.call(copy, 3) }}>copy</button>
}
```

```rx
-- accept
export default component App() {
  source rows := [1, 2]
  <button onClick={() => { let copy = [...rows]; copy.push(3) }}>copy</button>
}
```
