# S-module-54 — `reads`: a call that writes nothing, asked where it is made once

Rules exercised: R-io-5, MO-15f. `pure` says two things of a call: it writes nothing that was there before it
(quiet), and its answer depends only on what it is given (determined). Only an answer that is kept needs the second:
an equation and a view are computed again only when what they read changes, so a call whose answer also depends on
the clock, a stored value or configuration another export writes shows an old answer, and nothing asks again. A call
made once needs the first alone — at a module's top level, in an equation that never changes; as a source's first
value; awaited; in a handler. `reads` says that: the call writes nothing, and what it reads may change. It is accepted
where the call is made once and refused where its answer is kept, with why (rx-declare writes the reason above a row
it drafts, `//@ reads: …`). `pure` on an import does not lower a drafted `reads` (the draft read the code); a row
written by hand that says `reads` is the row's.

## Modules

```rx
-- module: ./clock.d.rx
//@ reads: it calls Date.now (the clock) at clock.js:1
export reads fn now(): number
export pure fn stamp(t: number): string
export reads fn load(key: string): string
```

```rx
-- module: ./io.d.rx
export fn log(s: string): void
```

## Program

```rx
import { now, stamp, load } from "./clock.js"
import reads { today } from "./days.js"
started = now()
day = today()
export default component App() {
  source t := now()
  source saved := load("k")
  <button class="b" onClick={() => { t := now() }}>{stamp(t)} {saved} {stamp(started)} {day}</button>
}
```

## Rejected variants

An equation keeps what the call answered: nothing will ask it again.

```rx
-- reject: IO_IN_REACTIVE
import { now, stamp } from "./clock.js"
export default component App() {
  later = now()
  <p>{stamp(later)}</p>
}
```

A view keeps it too: the text never updates.

```rx
-- reject: IO_IN_REACTIVE
import { now, stamp } from "./clock.js"
export default component App() {
  <p>{stamp(now())}</p>
}
```

An equation of the module's top level that reads a source is computed again when the source changes, and keeps its
answer between: it is an equation like any.

```rx
-- reject: IO_IN_REACTIVE
import { load } from "./clock.js"
source key := "k"
value = load(key)
export default component App() {
  <p>{value}</p>
}
```

A fn is computed again where it is called: what it reads is no fn's.

```rx
-- reject: IO_IN_FN
import { now } from "./clock.js"
fn later(): number => now()
export default component App() {
  source t := later()
  <p>{t}</p>
}
```

A closure made in a source's first value may be called later, where its answer is kept.

```rx
-- reject: IO_IN_REACTIVE
import { now } from "./clock.js"
export default component App() {
  source f := () => now()
  <p>{f()}</p>
}
```

`reads` on the import cannot lower a row written by hand that says the call is io.

```rx
-- reject: IMPORT_ROW_MISMATCH
import reads { log } from "./io.js"
export default component App() {
  <p onClick={() => { log("x") }}>x</p>
}
```

`import reads` is said of JavaScript.

```rx
-- reject: PARSE
import reads { a } from "./other.rx"
export default component App() {
  <p>{a}</p>
}
```
