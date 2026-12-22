# S-parse-hints — JavaScript habits name their .rx form

Rules exercised: W-1, W-2, W-6, SC-3, 07. Each rejected variant is a line a JavaScript, React or Solid writer would
write; the parse error carries the code (guide/diagnostics.md) and the `.rx` it most likely meant.

## Program

```
export default component App() {
  source n := 0
  double = n * 2
  <button onClick={() => { n := n + 1 }}>{n} {double}</button>
}
```

## Frames

| instant | action              | frame |
| ------- | ------------------- | ----- |
| 0       | mount               | `0 0` |
| 1       | handler `n := 2`    | `2 4` |

## Rejected variants

```
-- accept
export default component App() {
  const n = 1
  <p>{n}</p>
}
```

```
-- reject: JS_LOCAL
let n = 1
export default component App() {
  <p>{n}</p>
}
```

```
-- reject: JS_FUNCTION
function twice(x) { return x * 2 }
export default component App() {
  <p>{twice(1)}</p>
}
```

```
-- reject: JS_RETURN
export default component App() {
  source n := 1
  return <p>{n}</p>
}
```

```
-- reject: JS_API
export default component App() {
  [n, setN] = createSignal(0)
  <p>{n}</p>
}
```

```
-- reject: ASSIGNMENT
export default component App() {
  source n := 0
  <button onClick={() => { n = n + 1 }}>{n}</button>
}
```

```
-- reject: ASSIGNMENT
export default component App() {
  source n := 0
  <button onClick={() => { n += 1 }}>{n}</button>
}
```

```
-- reject: ASSIGNMENT
export default component App() {
  source n := 0
  <button onClick={() => { n++ }}>{n}</button>
}
```

```
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
export default component App() {
  source n := 0
  <button onClick={() => n := n + 1}>{n}</button>
}
```

```
-- reject: JS_MARKUP
export default component App() {
  source open := true
  source xs := [1, 2]
  <ul>{xs.map(x => <li>{x}</li>)}</ul>
}
```

```
-- reject: JS_MARKUP
export default component App() {
  source open := true
  source xs := [1, 2]
  <ul>{xs.map((x) => { return <li>{x}</li> })}</ul>
}
```

```
-- reject: JS_MARKUP
export default component App() {
  source open := true
  source xs := [1, 2]
  <div>{open && <p>hi</p>}</div>
}
```

```
-- reject: JS_MARKUP
export default component App() {
  source open := true
  source xs := [1, 2]
  <div>{open && (
    <p>hi</p>
  )}</div>
}
```

```
-- reject: JS_MARKUP
export default component App() {
  source open := true
  source xs := [1, 2]
  <div>{open ? <p>a</p> : <b>b</b>}</div>
}
```

```
-- reject: JS_MARKUP
component Home() { <p>home</p> }
fn page(o) => 1
export default component App() {
  x = page({ path: "/", component: <Home /> })
  <p>{x}</p>
}
```

```
-- reject: JS_MARKUP
export default component App() {
  source open := true
  source xs := [1, 2]
  <div>{open || <p>hi</p>}</div>
}
```

```
-- reject: JS_MARKUP
export default component App() {
  source open := true
  source xs := [1, 2]
  row = x => <li>{x}</li>
  <p>{xs.length}</p>
}
```

```
-- reject: JS_NEW
export default component App() {
  source open := true
  source xs := [1, 2]
  s = new Set(xs)
  <p>{xs.length}</p>
}
```

```
-- reject: JS_NEW
export default component App() {
  source open := true
  source xs := [1, 2]
  s = new Map()
  <p>{xs.length}</p>
}
```

```
-- reject: JS_NEW
export default component App() {
  source open := true
  source xs := [1, 2]
  s = new Date()
  <p>{xs.length}</p>
}
```

```
-- reject: JS_NEW
export default component App() {
  source open := true
  source xs := [1, 2]
  <button onClick={() => { xs := new Set() }}>{xs.length}</button>
}
```

```
-- reject: PARSE
export default component App() {
  source open := true
  source xs := [1, 2]
  source rows key id: { id: number }[] := []
  <p>{rows.length}</p>
}
```

```
-- accept
export default component App() {
  source open := true
  source xs := [1, 2]
  source rows: { id: number }[] key id := []
  <div>{if open { <p>{rows.length}</p> } else { <b>b</b> }}<ul>{for x in xs { <li>{x}</li> }}</ul></div>
}
```
