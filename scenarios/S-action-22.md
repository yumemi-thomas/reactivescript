# S-action-22 — an action that writes nothing holds the one it is started with

Rules: AC-1, AC-1n. `ping` has nothing to show, but it is part of the change,
so `askA`'s answer shows when `ping` has ended. An instant of its own for
either separates them.

## Program

```rx
export default component App() {
  source a := "idle"
  action askA() { try { let r = await fetch("a"); a := r } catch (e) { a := e.message } }
  action ping() { try { await fetch("ping") } catch {} }
  <p>{a}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `idle` |
| 1 | handler `askA(); ping()` | `idle` |
| 2 | resolve "a" "A" | `idle` |
| 3 | resolve "ping" 0 | `A` |

## Variant: apart

| instant | action | frame |
| ------- | ------ | ----- |
| 1 | handler `onFlush(() => { askA() }); onFlush(() => { ping() })` | `idle` |
| 2 | resolve "a" "A" | `A` |
| 3 | resolve "ping" 0 | `A` |

## Accepted variants and advice

The check says so, in either order. Two that show nothing hold nothing that
anyone sees.

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source a := "idle"
  action askA() { try { let r = await fetch("a"); a := r } catch (e) { a := e.message } }
  action ping() { try { await fetch("ping") } catch {} }
  <p>{a}</p>
  <button onClick={() => { askA(); ping() }}>go</button>
}
```

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source a := "idle"
  action askA() { try { let r = await fetch("a"); a := r } catch (e) { a := e.message } }
  action ping() { try { await fetch("ping") } catch {} }
  <p>{a}</p>
  <button onClick={() => { ping(); askA() }}>go</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source a := "idle"
  action ping() { try { await fetch("ping") } catch {} }
  action pong() { try { await fetch("pong") } catch {} }
  <p>{a}</p>
  <button onClick={() => { ping(); pong() }}>go</button>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source a := "idle"
  action askA() { try { let r = await fetch("a"); a := r } catch (e) { a := e.message } }
  action ping() { try { await fetch("ping") } catch {} }
  <p>{a}</p>
  <button onClick={() => { askA(); onFlush(() => { ping() }) }}>go</button>
}
```
