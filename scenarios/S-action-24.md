# S-action-24 — actions that belong together

Rules: AC-1, AC-5, AC-1n. A move takes a card from one list and puts it in the
other. Waiting for both says that they are one change on purpose; the advice
is quiet. What the action that starts them covers with `affects` ends with it,
so it covers them only while it waits for them.

## Program

```rx
export default component App() {
  source left := "card"
  source right := "-"
  source note := "calm"
  action take() { try { await fetch("take"); left := "-" } catch (e) { left := e.message } }
  action put() { try { await fetch("put"); right := "card" } catch (e) { right := e.message } }
  action move() { affects note; await Promise.all([take(), put()]) }
  action split() { affects note; onFlush(() => { take() }); onFlush(() => { put() }) }
  <p>{left} / {right} / {pending? note ? "moving" : "calm"}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `card / - / calm` |
| 1 | handler `move()` | `card / - / moving` |
| 2 | resolve "take" 0 | `card / - / moving` |
| 3 | resolve "put" 0 | `- / card / calm` |

## Variant: apart

| instant | action | frame |
| ------- | ------ | ----- |
| 1 | handler `split()` | `card / - / calm` |
| 2 | resolve "take" 0 | `- / - / calm` |
| 3 | resolve "put" 0 | `- / card / calm` |

## Accepted variants and advice

Told when nothing says that they belong together; quiet when the run waits for
both, whether it is an action or the handler, and whether it waits for them
at once or keeps what they answer and waits for each.

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source left := "card"
  source right := "-"
  action take() { try { await fetch("take"); left := "-" } catch (e) { left := e.message } }
  action put() { try { await fetch("put"); right := "card" } catch (e) { right := e.message } }
  <p>{left} / {right}</p>
  <button onClick={() => { take(); put() }}>go</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source left := "card"
  source right := "-"
  action take() { try { await fetch("take"); left := "-" } catch (e) { left := e.message } }
  action put() { try { await fetch("put"); right := "card" } catch (e) { right := e.message } }
  <p>{left} / {right}</p>
  <button onClick={() => { await Promise.all([take(), put()]) }}>go</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source left := "card"
  source right := "-"
  action take() { try { await fetch("take"); left := "-" } catch (e) { left := e.message } }
  action put() { try { await fetch("put"); right := "card" } catch (e) { right := e.message } }
  action move() { await Promise.all([take(), put()]) }
  <p>{left} / {right}</p>
  <button onClick={() => { move() }}>go</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source left := "card"
  source right := "-"
  action take() { try { await fetch("take"); left := "-" } catch (e) { left := e.message } }
  action put() { try { await fetch("put"); right := "card" } catch (e) { right := e.message } }
  action move() { try { let p = take(); let q = put(); await p; await q } catch {} }
  <p>{left} / {right}</p>
  <button onClick={() => { move() }}>go</button>
}
```
