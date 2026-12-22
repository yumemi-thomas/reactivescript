# S-action-26 — A comment box: cleared at once, put back only where it is still empty

Rules: AC-1, AC-1e, AC-3, W-6, 07 §5, SV-7a.

## Program

```rx
export default component App() {
  source text := "hello"
  source status := "idle"
  source sending := false
  source log: string | string[] := "none"
  source box := { last: "" }
  action send() {
    if (text === "" || sending) { return }
    let sent = text
    guess sending := true
    text := ""
    status := await fetch("send") catch (e) => "failed"
    text := t => t === "" ? sent : t
  }
  action ask() {
    box.last := await fetch("last") catch (e) => "none"
  }
  <button onClick={() => { send() }}>send</button>
  <button onClick={() => { ask() }}>ask</button>
  <button onClick={() => { log := ["a", "b"] }}>log</button>
  <input value={text} onInput={(e) => { text := e.currentTarget.value }} />
  <p>{text}/{status}/{sending ? "busy" : "free"}/{box.last}/{Array.isArray(log) ? log.length : log}</p>
}
```

The application this comes from (`examples/desk`, 2026-12-22) met each of
these:

- `status := await …` is the `let` that waits, then the write of what it
  holds (07 §5), as `return await …` is.
- `text := t => t === "" ? sent : t` puts back what was read before the
  `await`, but only over the value it names. Text typed in the meantime is
  not overwritten, so it is no STALE_WRITE_BACK (AC-1e).
- `guess sending := true` stands under a guard that narrowed `sending` to
  `false`. A guess, like a write, takes what the source holds.
- `Array.isArray` is the one member of `Array` the language exposes (SV-7a).

## Frames

| instant | action                 | frame                               |
| ------- | ---------------------- | ----------------------------------- |
| 0       | mount                  | `sendaskloghello/idle/free//none`   |
| 1       | handler `send()`       | `sendaskloghello/idle/busy//none`   |
| 2       | reject "send" "no"     | `sendaskloghello/failed/free//none` |
| 3       | handler `ask()`        | `sendaskloghello/failed/free//none` |
| 4       | resolve "last" "x"     | `sendaskloghello/failed/free/x/none` |
| 5       | handler `log := ["a", "b"]` | `sendaskloghello/failed/free/x/2` |

## Accepted variants

```rx
-- accept: the name on the other side, and the test turned round
export default component App() {
  source text := "hello"
  source empty := ""
  action send() {
    let sent = text
    await fetch("send") catch (e) => ""
    text := t => empty !== t ? t : sent
  }
  <button onClick={() => { send() }}>{text}{empty}</button>
}
```

## Rejected variants

```rx
-- reject: STALE_WRITE_BACK
-- the value that stays is not the one tested
export default component App() {
  source row := { text: "a", done: false }
  action send() {
    let sent = row
    await fetch("send") catch (e) => ""
    row := r => r.text === "" ? sent : r
  }
  <button onClick={() => { send() }}>{row.text}</button>
}
```

```rx
-- reject: STALE_WRITE_BACK
-- a value compared with a part of itself names nothing
export default component App() {
  source text := "hello"
  action send() {
    let sent = text
    await fetch("send") catch (e) => ""
    text := t => t === t.trim() ? sent : t
  }
  <button onClick={() => { send() }}>{text}</button>
}
```

```rx
-- reject: STALE_WRITE_BACK
-- the old value is put where the present one is not the value named
export default component App() {
  source text := "hello"
  action send() {
    let sent = text
    await fetch("send") catch (e) => ""
    text := t => t === "" ? t : sent
  }
  <button onClick={() => { send() }}>{text}</button>
}
```

```rx
-- reject: AWAIT_IN_EXPRESSION
-- a computed key would be read after the wait
export default component App() {
  source rows := { a: "", b: "" }
  source key := "a"
  action ask() { rows[key] := await fetch("q") catch (e) => "" }
  <button onClick={() => { ask() }}>{rows.a}{key}</button>
}
```

```rx
-- reject: UNBOUND
-- only `isArray` of `Array`
export default component App() {
  source n := 3
  <p>{Array.of(n).length}</p>
}
```
