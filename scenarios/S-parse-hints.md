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
-- reject: JS_LOCAL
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

A handler's body that holds a `let` is still a block, and the error is where the block fails, not where the record a
`{` could also begin fails; `n++` is named wherever it is read as `n +` and a sign that begins nothing (2026-11-28,
solidjs/reactivescript#98: these were `JS_LOCAL` on the `let`, which is in a handler, and a bare `PARSE`):

```
-- reject: ASSIGNMENT
export default component App() {
  source n := 0
  <button onClick={() => {
    let k = 1
    n++
  }}>{n}</button>
}
```

```
-- reject: ASSIGNMENT
export default component App() {
  source n := 0
  <button onClick={() => {
    let k = 1
    n--
  }}>{n}</button>
}
```

```
-- reject: ASSIGNMENT
export default component App() {
  source n := 0
  action go() {
    let k = 1
    n++
  }
  <button onClick={() => { go() }}>{n}</button>
}
```

```
-- reject: REACTIVE_WRITE_IN_OWNED_SCOPE
export default component App() {
  source n := 0
  <button onClick={() => n := n + 1}>{n}</button>
}
```

A default is no assignment, and a global is no caller's name (`Math` is one of the built-ins `.rx` binds, 10 SV-7a; `document` is not):

```
-- reject: PARSE
fn f(a: number, b = 3): number => a + b
export default component App() {
  <p>{f(1, 2)}</p>
}
```

```
-- reject: UNBOUND
export default component App() {
  source n := 1.5
  <p>{document.title} {Math.round(n)}</p>
}
```

Markup where an expression is read, text at a block's top level, a call standing alone, and `type` as a name
(2026-11-29: a newcomer's port met each, and the message named none of the forms):

```
-- reject: MARKUP_AS_EXPRESSION
export default component App() {
  source xs := ["a"]
  <ul>{xs.map((s) => <li>{s}</li>)}</ul>
}
```

```
-- reject: MARKUP_AS_EXPRESSION
export default component App() {
  source ok := true
  <p>{ok ? <b>yes</b> : <i>no</i>}</p>
}
```

```
-- reject: TEXT_AT_TOP
export default component App() {
  source ok := true
  {if ok {
    by <a href="x">me</a>
  }}
}
```

```
-- reject: CALL_AT_TOP
export default component App() {
  source w := 0
  onSettled(() => { w := 1 })
  <p>{w}</p>
}
```

```
-- reject: TYPE_AS_NAME
fn asKind(s: string): string => s
export default component App() {
  type = asKind("a")
  <p>{type}</p>
}
```
