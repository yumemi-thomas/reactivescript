# S-await-1 — `await` where a view reads it, and `await … catch` as a statement

Rules: R-1, E-11, R-7, R-f-4, AC-1, AC-7, R-f-6.

## Program

```rx
error Declined(reason: string) => `declined: ${reason}`
component Badge(props: { v: string }) {
  <b>{props.v}</b>
}
export default component App() {
  source status := ""
  source more := false
  action place() {
    let r = await fetch("checkout") catch (e) => "none"
    status := `got ${r}`
  }

  errored fallback(e) { <p>error: {e.message}</p> } {
    loading fallback { <p>…</p> } {
      <p>{await fetch("x")} <Badge v={await fetch("y")} /> {more ? await fetch("z") : "-"} {status}</p>
    }
  }
}
```

07 §3: `await` may appear anywhere a view reads. A reader is not an
equation's memo, so each of its awaits is a flight of its own (R-1), asked
only while the conditions that reach it hold (E-11): `fetch("z")` is not
asked until `more` is true.

## Frames

| instant | action                    | frame              |
| ------- | ------------------------- | ------------------ |
| 0       | mount                     | `…`                |
| 1       | resolve "x" "a"           | `…`                |
| 2       | resolve "y" "b"           | `a b -`            |
| 3       | handler `place()`         | `a b -`            |
| 4       | reject "checkout" "no"    | `a b - got none`   |
| 5       | handler `more := true`    | `a b - got none`   |
| 6       | resolve "z" "c"           | `a b c got none`   |

Instant 4: the statement `let r = await fetch("checkout") catch (e) =>
"none"` is AC-1's statement-level await with R-f-4's catch: the rejection
is the statement's value, the body goes on, and the write lands with the
action's end. Instant 5: the reader re-asks with `more` true; the held
`loading` keeps showing the settled frame while `z` is in flight (H-5).

## Variant: a typed catch passes other classes to the `try` around it

```rx
error Declined(reason: string) => `declined: ${reason}`
export default component App() {
  source status := ""
  action place() {
    try {
      let r = await fetch("checkout") catch (e: Declined) => "declined"
      status := `got ${r}`
    } catch (e) {
      status := `failed: ${e.message}`
    }
  }

  <p>{status}</p>
}
```

| instant | action                    | frame          |
| ------- | ------------------------- | -------------- |
| 0       | mount                     | ``             |
| 1       | handler `place()`         | ``             |
| 2       | reject "checkout" "no"    | `failed: no`   |

The prelude's `fetch` fails with `Error`, which `catch (e: Declined)` does
not take: it is rethrown at the `await` (R-f-4, AC-7), and the `try` around
the statement catches it.

## Rejected variants

```rx
-- reject: AWAIT_IN_EXPRESSION
export default component App() {
  source status := ""
  action place() {
    try { status := `got ${await fetch("checkout")}` } catch {}
  }
  <p>{status}</p>
}
```

AC-1: a run suspends only at a statement — `await e`, `let v = await e`,
either with a `catch`. An `await` inside an imperative expression is
refused: bind it first (`let r = await fetch("checkout")`).

```rx
-- reject: UNCAUGHT_ACTION_FAILURE
error Declined(reason: string) => `declined: ${reason}`
export default component App() {
  source status := ""
  action place() {
    let r = await fetch("checkout") catch (e: Declined) => "declined"
    status := `got ${r}`
  }
  <p>{status}</p>
}
```

R-f-6: the typed catch discharges `Declined` only; `fetch` fails with
`Error`, which the body lets out.

Two questions awaited one after the other, the second reading nothing the
first answered, are a correct program — and a slow one: the second waits
for the first for nothing (Solid's `ASYNC_WATERFALL`). That is advice, not
an error (99, the advisory rows): the checker lists it beside its
diagnostics and the program is accepted. A second question that reads the
first's answer is no waterfall.

```rx
-- accept
import pure { fetch } from "./prelude"
export default component App() {
  source n := 0
  action load() { try { let a = await fetch("a"); let b = await fetch("b"); let c = await fetch(a); n := a + b + c } catch (e) { n := 0 } }
  <button onClick={() => { load() }}>{n}</button>
}
```


Advice follows the calls in one uninterrupted block. An intervening
command or a call inside a later argument can make order significant.
A guess immediately after an ignored answer may have missed its useful
window. A guess using the reply or replacing an earlier guess is different.

```rx
-- accept
-- advice: ASYNC_WATERFALL
import pure { fetch } from "./prelude"
import { send, token } from "./commands.js"
export default component App() {
  source status := ""
  source enabled := true
  action load() {
    try { let read = fetch; let a = await read("a"); let b = await read("b") } catch (e) { status := "failed" }
  }
  <button onClick={() => { load() }}>{status}</button>
}
```

```rx
-- accept
-- advice: none
import pure { fetch } from "./prelude"
import { send, token } from "./commands.js"
export default component App() {
  source status := ""
  source enabled := true
  action load() {
    try { let a = await fetch("a"); let key = "id:" + a; let b = await fetch(key) } catch (e) { status := "failed" }
  }
  <button onClick={() => { load() }}>{status}</button>
}
```

```rx
-- accept
-- advice: none
import pure { fetch } from "./prelude"
import { send, token } from "./commands.js"
export default component App() {
  source status := ""
  source enabled := true
  action load() {
    try { let a = await fetch("a"); send(); let b = await fetch("b") } catch (e) { status := "failed" }
  }
  <button onClick={() => { load() }}>{status}</button>
}
```

```rx
-- accept
-- advice: none
import pure { fetch } from "./prelude"
import { send, token } from "./commands.js"
export default component App() {
  source status := ""
  source enabled := true
  action load() {
    try { let a = await fetch("a"); let b = await fetch(token()) } catch (e) { status := "failed" }
  }
  <button onClick={() => { load() }}>{status}</button>
}
```

```rx
-- accept
-- advice: none
import pure { fetch } from "./prelude"
import { send, token } from "./commands.js"
export default component App() {
  source status := ""
  source enabled := true
  action load() {
    try { let a = await send(); let b = await send() } catch (e) { status := "failed" }
  }
  <button onClick={() => { load() }}>{status}</button>
}
```

```rx
-- accept
-- advice: GUESS_AFTER_AWAIT
import pure { fetch } from "./prelude"
import { send, token } from "./commands.js"
export default component App() {
  source status := ""
  source enabled := true
  action load() {
    try { await send(); guess status := "saving" } catch (e) { status := "failed" }
  }
  <button onClick={() => { load() }}>{status}</button>
}
```

```rx
-- accept
-- advice: none
import pure { fetch } from "./prelude"
import { send, token } from "./commands.js"
export default component App() {
  source status := ""
  source enabled := true
  action load() {
    try { let reply = await send(); guess status := reply } catch (e) { status := "failed" }
  }
  <button onClick={() => { load() }}>{status}</button>
}
```

```rx
-- accept
-- advice: none
import pure { fetch } from "./prelude"
import { send, token } from "./commands.js"
export default component App() {
  source status := ""
  source enabled := true
  action load() {
    try { guess status := "saving"; await send(); guess status := "saved" } catch (e) { status := "failed" }
  }
  <button onClick={() => { load() }}>{status}</button>
}
```

```rx
-- accept
-- advice: none
import pure { fetch } from "./prelude"
import { send, token } from "./commands.js"
export default component App() {
  source status := ""
  source enabled := true
  action load() {
    try { await send(); guess status := token() } catch (e) { status := "failed" }
  }
  <button onClick={() => { load() }}>{status}</button>
}
```

```rx
-- accept
-- advice: none
import pure { fetch } from "./prelude"
import { send, token } from "./commands.js"
export default component App() {
  source status := ""
  source enabled := true
  action load() {
    try { await send(); if (enabled) { guess status := "saved" } } catch (e) { status := "failed" }
  }
  <button onClick={() => { load() }}>{status}</button>
}
```
