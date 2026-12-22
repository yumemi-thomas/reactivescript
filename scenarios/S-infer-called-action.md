# S-infer-called-action — a called action reads what it is passed, not what the run wrote

Rules: AC-1d, AC-1, W-4.

## Program

```rx
export default component App() {
  source count := 0
  source seen := 0
  action record(n: number) { seen := n }
  action save() {
    let n = 1
    count := n
    let r = await fetch("save") catch (e) => ""
    record(n)
  }
  <button onClick={() => { save() }}>{count}:{seen}</button>
}
```

`record` runs in `save`'s change (AC-1). Reading `count` there would see the committed `0`, not the write, so the
checker refuses it (S-infer-5, #116). Passing the value as an argument is accepted: both writes land together when
`save` settles.

## Frames

| instant | action              | frame |
| ------- | ------------------- | ----- |
| 0       | mount               | `0:0` |
| 1       | handler `save()`    | `0:0` |
| 2       | resolve "save" "ok" | `1:1` |

## Rejected variants

```rx
-- reject: STALE_OWN_READ
export default component App() {
  source count := 0
  source seen := 0
  <button onClick={() => { count := count + 1; seen := latest count }}>{count} {seen}</button>
}
```

`latest` reads the writes other changes hold, not this change's own (AC-1h), so `latest count` after `count := …` in
the same run misses the write as a plain read does: the first click shows `1 0`, not `1 1` (#112). Keep the value in
a local, `let n = count + 1; count := n; seen := n`. Reading `latest count` before the write (S-infer-9) is not
refused.

```rx
-- reject: STALE_OWN_READ
export default component App() {
  source count := 0
  source seen := 0
  action record() { seen := count }
  action save() {
    count := 1
    let r = await fetch("save") catch (e) => ""
    record()
  }
  <div><button onClick={() => save()}>+</button>{count}:{seen}</div>
}
```

An action the run calls by name runs in the same change (AC-1), so moving the read into it changes nothing: `record`
still reads the committed `count`, and the click settles at `1:0` (#116). The diagnostic names the call. Pass the value
instead: `let n = 1; count := n; …; record(n)`, with `action record(n: number) { seen := n }` (S-infer-called-action).

```rx
-- reject: LOST_UPDATE
export default component App() {
  source issued := 0
  source cards := "a"
  action add(id: number) {
    issued := id
    let r = await fetch("add" + str(id)) catch (e) => ""
    cards := v => v + "/" + str(id)
  }
  <button onClick={() => add(issued + 1)}>{issued}:{cards}</button>
}
```

The same write, moved into the action: the handler computes the argument from `issued`, and `add` writes it back to
`issued` in the change the handler joined, so it is held. A second click before the first answer reads the committed
`issued` and asks for `add1` again (#116). Read `latest issued` where the argument is computed, or count in the
action with a functional write.

```rx
-- reject: ACTION_IN_SETTER
export default component App() {
  source seq := 0
  action add(n: number) { try { await fetch(`add:${n}`) } catch (e) {} }
  <button onClick={() => { seq := v => { let n = v + 1; add(n); return n } }}>{seq}</button>
}
```

A functional write computes a replacement from the borrowed value (W-6). An action called inside it starts in the middle
of the write, so it is unclear what it holds and what lands with it: the counter showed `1` before the add landed, and
the add's guess was missing (#113). Call the action from the handler, after the write:
`let n = latest seq + 1; seq := n; add(n)`.

### Further controls

```rx
-- accept
export default component App() {
  source issued := 0
  action add(id: number) {
    issued := id
    let result = await fetch(str(id)) catch (e) => ""
  }
  <button onClick={() => add(latest issued + 1)}>{issued}</button>
}
```

```rx
-- accept
export default component App() {
  source form := { name: "", email: "" }
  source n := 0
  action record() { log(form.email) }
  <button onClick={() => { form.name := "Ann"; record(); n := v => v + 1 }}>{n}</button>
}
```

```rx
-- reject: STALE_OWN_READ
export default component App() {
  source count := 0
  action record() { log(latest count) }
  action relay() { record() }
  <button onClick={() => { count := 1; relay() }}>{count}</button>
}
```

```rx
-- reject: LOST_UPDATE
export default component App() {
  source issued := 0
  action add(id: number) {
    let copy = id
    issued := copy
    let r = await fetch(str(id)) catch (e) => ""
  }
  action relay(id: number) { let next = id; add(next) }
  <button onClick={() => relay(issued + 1)}>{issued}</button>
}
```

```rx
-- accept
export default component App() {
  source count := 0
  source other := 0
  action bump() { count := count + 1 }
  fn twice() => count * 2
  <button onClick={() => { if (other == 1) { bump() } else { log(twice()) }; log(other) }}>{count}</button>
}
```

```rx
-- reject: MUTATION_IN_PLACE
export default component App() {
  source items := [1]
  <button onClick={() => { let append = xs => xs.push(2); items := append }}>{len(items)}</button>
}
```

```rx
-- reject: WRITE_IN_SETTER
export default component App() {
  source n := 0
  source other := 1
  <button onClick={() => { let change = v => { guess other := v; return v + 1 }; n := change }}>{n}</button>
}
```

```rx
-- reject: STALE_OWN_READ
// callee writes, caller reads after the call
export default component App() {
  source count := 0
  action bump() { count := count + 1 }
  <button onClick={() => { bump(); log(count) }}>{count}</button>
}
```

```rx
-- reject: STALE_OWN_READ
// callee writes, caller reads latest after the call
export default component App() {
  source count := 0
  action bump() { count := count + 1 }
  <button onClick={() => { bump(); log(latest count) }}>{count}</button>
}
```

```rx
-- reject: STALE_OWN_READ
// write, then call fn that reads the slot
export default component App() {
  source count := 0
  fn show() => count * 2
  <button onClick={() => { count := count + 1; log(show()) }}>{count}</button>
}
```

```rx
-- reject: STALE_OWN_READ
// action passed as prop-like local alias then called after write
export default component App() {
  source count := 0
  action report() { log(count) }
  <button onClick={() => { let f = report; count := 5; f() }}>{count}</button>
}
```

```rx
-- reject: STALE_OWN_READ
// two-level: write, call a, a calls b which reads
export default component App() {
  source count := 0
  action b() { log(count) }
  action a() { b() }
  <button onClick={() => { count := 5; a() }}>{count}</button>
}
```

```rx
-- reject: ACTION_IN_SETTER
// setter calling an fn that calls an action
export default component App() {
  source seq := 0
  source n := 0
  action add(v) { n := v }
  <button onClick={() => { let go = v => { add(v); return v + 1 }; seq := go }}>{seq}</button>
}
```

```rx
-- reject: WRITE_IN_SETTER
// write inside setter
export default component App() {
  source seq := 0
  source other := 0
  <button onClick={() => { seq := v => { other := v; return v + 1 } }}>{seq}:{other}</button>
}
```

```rx
-- reject: STALE_OWN_READ
export default component App() {
 source count := 0
 source other := 1
 fn report() => latest count
 <button onClick={() => { count := 1; log(report()) }}>{count}</button>
}
```

```rx
-- reject: STALE_OWN_READ
export default component App() {
 source count := 0
 source other := 1
 fn report() => count
 <button onClick={() => { let f = report; count := 1; log(f()) }}>{count}</button>
}
```

```rx
-- reject: STALE_OWN_READ
export default component App() {
 source count := 0
 source other := 1
 action change() { count := 1 }
 <button onClick={() => { let box = { change: change }; box.change(); log(count) }}>{count}</button>
}
```

```rx
-- reject: STALE_OWN_READ
export default component App() {
 source count := 0
 source other := 1
 action change() { count := 1 }
 action relay() { let f = change; f() }
 <button onClick={() => { relay(); log(count) }}>{count}</button>
}
```

```rx
-- reject: WRITE_IN_SETTER
export default component App() {
 source count := 0
 source other := 1
 
 <button onClick={() => { let f = v => { other := v; return v }; let box = { set: f }; count := box.set }}>{count}</button>
}
```
