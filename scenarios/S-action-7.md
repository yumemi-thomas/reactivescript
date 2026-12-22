# S-action-7 — a list changed in place is the function's own

Rules: W-1a, W-1b, R-io-5a, R-f-6a.

## Program

```rx
fn stack() => ({ push: x => x + "!", pop: () => "none" })

export default component App() {
  source names := ["b", "a"]
  action add(name: string) {
    let next = [...names]
    for (const n of [name, name + name]) { next.push(n) }
    next.sort()
    names := next
  }
  <p>{names.join(" ")}</p>
  <p>{stack().push("x")}</p>
  <button onClick={() => { add("c") }}>add</button>
  <button onClick={() => { names := names.toSorted().reverse() }}>sort</button>
}
```

`push`, `sort` and `reverse` change the list they are called on, and tell no
one. They are written on a list the function made itself and has given to no
one yet: a literal, a copy (`[...names]`, `names.slice()`), or what a method
that answers a new list answers (`toSorted`, `map`). The write of the source
is what its readers see. `stack()` answers a record with a `push` of its own:
a field, not a list's method.

## Frames

| instant | action                       | frame              |
| ------- | ---------------------------- | ------------------ |
| 0       | mount                        | `b ax!addsort`     |
| 1       | handler `add("c")`           | `a b c ccx!addsort` |
| 2       | handler `names := names.toSorted().reverse()` | `cc c b ax!addsort` |

## Rejected variants

```rx
-- reject: LIST_NOT_OWN
fn newest(xs) => xs.reverse()
export default component App() {
  source names := ["b", "a"]
  <p>{newest([...names])[0]}</p>
}
```

`newest` cannot tell whose list it is given. `xs.toReversed()` answers a new
one.

```rx
-- reject: LIST_NOT_OWN
export default component App() {
  source names := ["b", "a"]
  <button onClick={() => { let all = []; setTimeout(() => { all.push("c") }, 0); names := [...names] }}>{names.length}</button>
}
```

A closure given to a JS function may run after the function that made the list
ended, and whoever was given the list since would see it change. A list's own
callbacks (`forEach`, `map`) run at once, and may fill it.

```rx
-- reject: LIST_NOT_OWN
export default component App() {
  source names := ["b", "a"]
  <button onClick={() => { let next = [...names]; names := next; next.push("c") }}>{names.length}</button>
}
```

Once written to the source, the list is the source's.

```rx
-- reject: FUNCTION_ADAPTER
export default component App() {
  source names := ["b", "a"]
  <button onClick={() => { let next = [...names]; [].push.apply(next, ["c"]); names := next }}>{names.length}</button>
}
```

`next.push(...["c"])` is the same call, on the list itself.

```rx
-- accept
export default component App(props: { names?: string[] }) {
  source kept := 0
  <button onClick={() => { let next = props.names?.slice() ?? []; next.push("c"); kept := next.length }}>{kept}</button>
}
```

```rx
-- accept
export default component App() {
  source names := ["b", "a"]
  <button onClick={() => { let all = []; names.forEach(n => { all.push(n + n) }); names := all }}>{names.length}</button>
}
```

```rx
-- accept
export default component App() {
  source total := ""
  <button onClick={() => { total := ["b", "a"].reduce((all, n) => { all.push(n); return all }, []).join("+") }}>{total}</button>
}
```

The list `reduce` starts from is made there, and each turn is handed the same
one.
