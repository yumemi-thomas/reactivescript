# S-action-13 — one run starts two actions: one change

Rules: W-3, AC-1, AC-1n. The handler starts both, so they are one change:
"doing" has failed at instant 2 and its message shows when "todo" ends. The
check says so (`STARTED_TOGETHER`). A click later is not held.

## Program

```rx
export default component App() {
  source todo := "idle"
  source doing := "idle"
  source n := 0
  action askTodo() { try { let r = await fetch("todo"); todo := r } catch (e) { todo := `error: ${e.message}` } }
  action askDoing() { try { let r = await fetch("doing"); doing := r } catch (e) { doing := `error: ${e.message}` } }
  <p>{todo} / {doing} / {n}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `idle / idle / 0` |
| 1 | handler `askTodo(); askDoing()` | `idle / idle / 0` |
| 2 | reject "doing" "offline" | `idle / idle / 0` |
| 3 | handler `n := 1` | `idle / idle / 1` |
| 4 | resolve "todo" "two cards" | `two cards / error: offline / 1` |

## Accepted variants and advice

An apply block is one run too.

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source todo := "idle"
  source doing := "idle"
  action askTodo() { try { let r = await fetch("todo"); todo := r } catch (e) { todo := `error: ${e.message}` } }
  action askDoing() { try { let r = await fetch("doing"); doing := r } catch (e) { doing := `error: ${e.message}` } }
  effect () { askTodo(); askDoing() }
  <p>{todo} / {doing}</p>
}
```

So is an action that starts them and awaits nothing itself.

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source todo := "idle"
  source doing := "idle"
  action askTodo() { try { let r = await fetch("todo"); todo := r } catch (e) { todo := `error: ${e.message}` } }
  action askDoing() { try { let r = await fetch("doing"); doing := r } catch (e) { doing := `error: ${e.message}` } }
  action reload() { askTodo(); askDoing() }
  <button onClick={() => { reload() }}>go</button>
  <p>{todo} / {doing}</p>
}
```

One under an `if` beside one that always starts.

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source todo := "idle"
  source doing := "idle"
  action askTodo() { try { let r = await fetch("todo"); todo := r } catch (e) { todo := `error: ${e.message}` } }
  action askDoing() { try { let r = await fetch("doing"); doing := r } catch (e) { doing := `error: ${e.message}` } }
  source on := true
  <button onClick={() => { askTodo(); if (on) { askDoing() } }}>go</button>
  <p>{todo} / {doing}</p>
}
```

One action started again on each turn of a loop, or for each item.

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source rows := [{ id: 1, on: true }, { id: 2, on: false }]
  source seen := ""
  source calm := ""
  action ask(id: number) { try { let r = await fetch(`row${id}`); seen := s => s + r } catch (e) { seen := s => s + e.message } }
  <p>{seen}{calm}{rows.length}</p>
  <button onClick={() => { for (const r of rows) { ask(r.id) } }}>go</button>
}
```

```rx
-- accept
-- advice: STARTED_TOGETHER
export default component App() {
  source rows := [{ id: 1, on: true }, { id: 2, on: false }]
  source seen := ""
  source calm := ""
  action ask(id: number) { try { let r = await fetch(`row${id}`); seen := s => s + r } catch (e) { seen := s => s + e.message } }
  <p>{seen}{calm}{rows.length}</p>
  <button onClick={() => { rows.forEach(r => { ask(r.id) }) }}>go</button>
}
```

What the action does after its `await` may be to tell the parent.

```rx
-- accept
-- advice: STARTED_TOGETHER
component Lane(props: { name: string; onAnswer: (text: string) => void }) {
  action send(name: string) { try { let r = await fetch(name); props.onAnswer(r) } catch (e) { props.onAnswer(e.message) } }
  effect () { send("a"); send("b") }
  <i>{props.name}</i>
}
export default component App() {
  source log := ""
  <p>{log}<Lane name="x" onAnswer={t => { log := l => l + t }} /></p>
}
```

None of the following is one change that hides an answer, or the fix would not
help it.

Each in an instant of its own.

```rx
-- accept
-- advice: none
export default component App() {
  source todo := "idle"
  source doing := "idle"
  action askTodo() { try { let r = await fetch("todo"); todo := r } catch (e) { todo := `error: ${e.message}` } }
  action askDoing() { try { let r = await fetch("doing"); doing := r } catch (e) { doing := `error: ${e.message}` } }
  effect () { onFlush(() => { askTodo() }); onFlush(() => { askDoing() }) }
  <p>{todo} / {doing}</p>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source rows := [{ id: 1, on: true }, { id: 2, on: false }]
  source seen := ""
  source calm := ""
  action ask(id: number) { try { let r = await fetch(`row${id}`); seen := s => s + r } catch (e) { seen := s => s + e.message } }
  <p>{seen}{calm}{rows.length}</p>
  <button onClick={() => { for (const r of rows) { onFlush(() => { ask(r.id) }) } }}>go</button>
}
```

One after the other, or waited for together.

```rx
-- accept
-- advice: none
export default component App() {
  source todo := "idle"
  source doing := "idle"
  action askTodo() { try { let r = await fetch("todo"); todo := r } catch (e) { todo := `error: ${e.message}` } }
  action askDoing() { try { let r = await fetch("doing"); doing := r } catch (e) { doing := `error: ${e.message}` } }
  action both() { await askTodo(); await askDoing() }
  <button onClick={() => { both() }}>go</button>
  <p>{todo} / {doing}</p>
}
```

Tests of their own may exclude each other, and a test in a loop may pass once.

```rx
-- accept
-- advice: none
export default component App() {
  source todo := "idle"
  source doing := "idle"
  action askTodo() { try { let r = await fetch("todo"); todo := r } catch (e) { todo := `error: ${e.message}` } }
  action askDoing() { try { let r = await fetch("doing"); doing := r } catch (e) { doing := `error: ${e.message}` } }
  source at := "todo"
  <button onClick={() => { if (at == "todo") { askTodo() }; if (at == "doing") { askDoing() } }}>go</button>
  <p>{todo} / {doing}</p>
}
```

```rx
-- accept
-- advice: none
export default component App() {
  source rows := [{ id: 1, on: true }, { id: 2, on: false }]
  source seen := ""
  source calm := ""
  action ask(id: number) { try { let r = await fetch(`row${id}`); seen := s => s + r } catch (e) { seen := s => s + e.message } }
  <p>{seen}{calm}{rows.length}</p>
  <button onClick={() => { for (const r of rows) { if (r.on) { ask(r.id) } } }}>go</button>
}
```

The writes after the `await` do not wait for the change.

```rx
-- accept
-- advice: none
export default component App() {
  source todo := "idle"
  source doing := "idle"
  action askTodo() { try { let r = await fetch("todo"); onFlush(() => { todo := r }) } catch {} }
  action askDoing() { try { let r = await fetch("doing"); onFlush(() => { doing := r }) } catch {} }
  effect () { askTodo(); askDoing() }
  <p>{todo} / {doing}</p>
}
```

They only guess, and ask again.

```rx
-- accept
-- advice: none
export default component App() {
  source todo = await fetch("todo") -> ""
  source doing = await fetch("doing") -> ""
  action clearTodo() { guess todo := ""; try { await fetch("a") } catch {}; refresh todo }
  action clearDoing() { guess doing := ""; try { await fetch("b") } catch {}; refresh doing }
  {errored fallback(e) { <p>{e.message}</p> } { <p>{todo} / {doing}</p> }}
  <button onClick={() => { clearTodo(); clearDoing() }}>go</button>
}
```

An action that awaits nothing holds nothing.

```rx
-- accept
-- advice: none
export default component App() {
  source todo := "idle"
  source doing := "idle"
  action a() { todo := "a" }
  action b() { doing := "b" }
  <p>{todo} / {doing}</p>
  <button onClick={() => { a(); b() }}>go</button>
}
```

Both write one source before their `await`: they are one change however they
are started (H-2). The advice is about that write.

```rx
-- accept
-- advice: WRITE_BEFORE_AWAIT
export default component App() {
  source rows := [{ id: 1, on: true }, { id: 2, on: false }]
  source seen := ""
  source calm := ""
  action ask(id: number) { try { let r = await fetch(`row${id}`); seen := s => s + r } catch (e) { seen := s => s + e.message } }
  action slow(id: number) { calm := "…"; try { let r = await fetch(`row${id}`); seen := s => s + r } catch {} }
  <p>{seen}{calm}{rows.length}</p>
  <button onClick={() => { for (const r of rows) { slow(r.id) } }}>go</button>
}
```
