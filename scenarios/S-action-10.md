# S-action-10 — after an `await`, a source is written by one family of runs

Rules exercised: AC-1m, AC-1l, AC-1b, W-6. The run that started last writes — among the runs AC-1l numbers together: those
of one declared action, and those of every handler that is an action. Measured in both builds (round D1, 2026-12-02):
two declared actions writing one source after their `await`, an action and a handler, two actions that call one helper
after it, and a handler that awaits and writes nothing itself (so is no action, and its runs are numbered by nothing)
calling an action, a prop's or a context's function after it — each ended on the older click's answer. Each is refused.
A functional write (every run's lands) and a write at a path of keys the run chooses stay accepted, as AC-1l lets them
land.

## Modules

```rx
-- module: ./api.d.rx
export fn save(x: string): Promise<string>
```

## Program

```rx
import { save } from "./api"
export default component App() {
  source shown := "none"
  source log: string[] := []
  source done: { a: string; b: string } := { a: "", b: "" }
  action load(which: string) { try { let r = await save(which); shown := r } catch (e) { } }
  action noteA() { try { let r = await save("a"); log := v => [...v, r]; done.a := r } catch (e) { } }
  action noteB() { try { let r = await save("b"); log := v => [...v, r]; done.b := r } catch (e) { } }
  <button onClick={() => load("slow")}>s</button>
  <button onClick={() => load("fast")}>f</button>
  <p>{shown} {log.join(",")} {done.a}{done.b}</p>
}
```

## Rejected variants

Two declared actions:

```rx
-- reject: TWO_ASYNC_WRITERS
import { save } from "./api"
export default component App() {
  source shown := "none"
  action loadA() { try { let r = await save("slow"); shown := r } catch (e) { } }
  action loadB() { try { let r = await save("fast"); shown := r } catch (e) { } }
  <button onClick={() => loadA()}>s</button>
  <button onClick={() => loadB()}>f</button>
  <p>{shown}</p>
}
```

An action and a handler:

```rx
-- reject: TWO_ASYNC_WRITERS
import { save } from "./api"
export default component App() {
  source shown := "none"
  action loadA() { try { let r = await save("slow"); shown := r } catch (e) { } }
  <button onClick={() => loadA()}>s</button>
  <button onClick={() => { try { let r = await save("fast"); shown := r } catch (e) { } }}>f</button>
  <p>{shown}</p>
}
```

A handler that writes nothing itself, calling an action after its `await`:

```rx
-- reject: AWAIT_THEN_CALL
import { save } from "./api"
export default component App() {
  source shown := "none"
  action put(v: string) { shown := v }
  <input onInput={(e) => { try { let r = await save(e.target.value); put(r) } catch (err) { } }} />
  <p>{shown}</p>
}
```

…and a prop's function:

```rx
-- reject: AWAIT_THEN_CALL
import { save } from "./api"
component Box(props: { onResult: (v: string) => void }) {
  <input onInput={(e) => { try { let r = await save(e.target.value); props.onResult(r) } catch (err) { } }} />
}
export default component App() {
  source shown := "none"
  <Box onResult={(v) => { shown := v }} />
  <p>{shown}</p>
}
```
