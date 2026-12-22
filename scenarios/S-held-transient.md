# S-held-transient — a value an action sets and puts back

Rules: AC-1p, AC-1, AC-3, R-12, W-4.

## Program

```rx
export default component App() {
  source busy := false
  source sending := false
  label = busy ? "saving" : "idle"
  action save() {
    if (latest busy) { return }
    busy := true
    let r = await fetch("save") catch (e) => ""
    busy := false
  }
  action send() {
    try { guess sending := true; let r = await fetch("send") } catch (e) { log(e.message) }
  }
  <p>{latest busy ? "wait" : "ready"} {latest label} {sending ? "sending" : "still"}</p>
}
```

An action's writes show when it ends (AC-1), so a plain read of `busy` sees
`false` before, during and after `save`. `latest busy` sees the held value: a
second run leaves the request alone, and the page shows it. A `guess` shows at
once to a plain read, and leaves by itself.

## Frames

| instant | action                     | frame                 | effect    |
| ------- | -------------------------- | --------------------- | --------- |
| 0       | mount                      | `ready idle still`    | —         |
| 1       | handler `save()`           | `wait saving still`   | —         |
| 2       | handler `save()`           | `wait saving still`   | —         |
| 3       | resolve "save" "ok"        | `ready idle still`    | —         |
| 4       | handler `send()`           | `ready idle sending`  | —         |
| 5       | reject "send" "offline"    | `ready idle still`    | log(offline) |

## Rejected variants

Every path puts the value back, so nothing on the page can change: the button
never disables, and a second click sends a second request.

```rx
-- reject: HELD_TRANSIENT_READ
export default component App() {
  source busy := false
  action save() {
    try { busy := true; let r = await fetch("save"); busy := false } catch (e) { busy := false }
  }
  <button disabled={busy} onClick={() => { save() }}>save</button>
}
```

```rx
-- reject: HELD_TRANSIENT_READ
export default component App() {
  source busy := false
  action save() {
    try { busy := true; let r = await fetch("save") } catch (e) { log(e.message) } finally { busy := false }
  }
  <button onClick={() => { save() }}>{busy ? "saving" : "save"}</button>
}
```

The same through an equation that reads it.

```rx
-- reject: HELD_TRANSIENT_READ
export default component App() {
  source status := "idle"
  label = status == "saving" ? "wait" : "ready"
  action run() {
    status := "saving"
    let r = await fetch("save") catch (e) => ""
    status := "idle"
  }
  <button onClick={() => { run() }}>{label}</button>
}
```

## Accepted variants

One path leaves the value, or another handler writes it: the page can change.

```rx
-- accept
-- advice: WRITE_BEFORE_AWAIT
export default component App() {
  source busy := false
  action save() {
    try { busy := true; let r = await fetch("save"); busy := false } catch (e) { log(e.message) }
  }
  <button disabled={busy} onClick={() => { save() }}>save</button>
}
```

```rx
-- accept
-- advice: WRITE_BEFORE_AWAIT
export default component App() {
  source busy := false
  action save() {
    try { busy := true; let r = await fetch("save"); busy := false } catch (e) { busy := false }
  }
  <button disabled={busy} onClick={() => { save() }}>save</button>
  <button onClick={() => { busy := true }}>block</button>
}
```

A value every view reads with `latest` shows at once: no advice.

```rx
-- accept
-- advice: none
export default component App() {
  source busy := false
  action save() {
    try { busy := true; let r = await fetch("save"); busy := false } catch (e) { busy := false }
  }
  <button disabled={latest busy} onClick={() => { save() }}>save</button>
}
```

Testing the held value narrows neither the source nor what may be written to
it: a boolean is still legal, and a string still fails the type check.

```rx
-- types: TS2345
export default component App() {
  source busy := false
  <button onClick={() => { if (latest busy == false) { busy := "yes" } }}>save</button>
}
```

A promise that may settle at a commit (a router's `navigate`) shows what the
action holds so far (AC-1m), so a value set before it is not refused.

```rx
-- accept
-- advice: WRITE_BEFORE_AWAIT
export default component App(props: { go: () => Promise<void> }) {
  source busy := false
  action save() {
    try { busy := true; await props.go() } catch (e) { log(e.message) } finally { busy := false }
  }
  <button disabled={busy} onClick={() => { save() }}>save</button>
}
```
