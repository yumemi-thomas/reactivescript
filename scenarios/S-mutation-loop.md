# S-mutation-loop — a loop's turn over a source is a row of it: written at its place

Rules: W-1a, W-6, 07 §5.

From the final review (F4, at c3b42417): `for (const t of todos) { t.tags.push("x") }` in a handler was accepted, and the
push was lost on all four runners — the turn is the row itself (Solid's store refused the change outside its setter). A
turn of an imperative loop over a source, an equation or a prop is now a row of it for W-1a, as a view's `for` row is
(rejected below), and the message names the place to write instead: the program is that form — the row found by its
index, its path written with an updater (W-6), which every reader of the row is told of.

## Program

```rx
export default component App() {
  source todos := [{ id: 1, tags: ["a"] }, { id: 2, tags: ["b"] }]
  action tag(id: number, x: string) { let i = todos.findIndex((t) => t.id == id); todos[i].tags := v => [...v, x] }
  action tagAll(x: string) { for (const t of todos) { tag(t.id, x) } }
  <p>{todos.map((t) => t.tags.join("")).join(" ")}</p>
}
```

## Frames

| instant | action                  | frame       |
| ------- | ----------------------- | ----------- |
| 0       | mount                   | `a b`       |
| 1       | handler `tag(2, "c")`   | `a bc`      |
| 2       | handler `tagAll("x")`   | `ax bcx`    |

## Rejected variants

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source todos := [{ id: 1, tags: ["a"] }, { id: 2, tags: ["b"] }]
  action tagAll(x: string) { for (const t of todos) { t.tags.push(x) } }
  <p>{todos.map((t) => t.tags.join("")).join(" ")}</p>
}
```
