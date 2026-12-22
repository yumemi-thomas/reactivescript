# S-region-13 — a relay across modules, and a local fn with state

Rules O-3, O-4a, MO-3. A relay calls one parameter with another. The fact
travels where the relay goes: through another relay, an import, a barrel,
a printed signature row (`relays([[r, p, a]])`: it calls parameter `r` with
parameter `a` at position `p`) and a host declaration
(`relays(send(read))`). Where the receiver is known, the argument is
checked against what the receiver keeps. A local fn that declares state
captures what its declarations and result name, as one without state does.

## Modules

```rx
-- module: ./relay.rx
export action relay(send: (read: () => number) => void, read: () => number) { send(read) }
export action twice(send: (read: () => number) => void, read: () => number) { relay(send, read) }
export source kept: (() => number)[] := []
export action store(read: () => number) { kept := [...kept, read] }
export fn pick() => store
export fn later(x: () => number) => () => x() + 1
```

```rx
-- module: ./barrel.rx
export { relay, twice, later } from "./relay.rx"
```

```rx
-- module: ./kit.d.rx
export action handOver(send, read) relays([[0,0,1]])
```

```rx
-- module: ./host.d.rx
export fn hand(send: (read: () => number) => void, read: () => number): void relays(send(read))
export fn keep(read: () => number): void keeps(read)
```

## Program

```rx
import { relay, twice } from "./barrel.rx"
import { hand, keep } from "./host.js"

component Child(props: { onRead: (read: () => number) => void }) {
  source k := 7
  <button onClick={() => { relay(props.onRead, () => k) }}>child</button>
}

export default component App() {
  source handlers: (() => number)[] := []
  source result := 0
  source open := true
  action register(read: () => number) { handlers := [...handlers, read] }
  action run(read: () => number) { result := read() }
  <div>{if open {
    source n := 42
    source mine: (() => () => number)[] := []
    fn reader() {
      source hits := 0
      return () => n + hits
    }
    <button onClick={() => { relay(run, () => n); twice(register, () => 1); hand(run, () => n); hand(keep, () => 2); mine := [...mine, reader] }}>go</button>
  }}</div>
  <Child onRead={run} />
  <output>{result}</output>
}
```

A component that hands its prop to a relay lends what the relay passes
it, as if it called the prop itself (rejected below, with `register`).
Aliases and returns carry the same facts: a keeper
returned by a fn (`pick()(…)`, also imported), a closure returned around
the argument (`later(…)`), and a record holding it.

Controls: a receiver that only calls the closure (`run`) may get a closure
over the branch; a keeper may get one over nothing; a stateful fn stored
in its own branch outlives nothing. A component may relay a closure over
its own state to its prop when what is passed for the prop only calls it.

## Rejected variants

```rx
-- reject: REGION_ESCAPE
import { relay } from "./relay.rx"
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action register(read: () => number) { handlers := [...handlers, read] }
  <div>{if open {
    source n := 42
    <button onClick={() => { relay(register, () => n) }}>go</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
import { twice } from "./barrel.rx"
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action register(read: () => number) { handlers := [...handlers, read] }
  <div>{if open {
    source n := 42
    <button onClick={() => { twice(register, () => n) }}>go</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
import { handOver } from "./kit.rx"
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action register(read: () => number) { handlers := [...handlers, read] }
  <div>{if open {
    source n := 42
    <button onClick={() => { handOver(register, () => n) }}>go</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
import { hand, keep } from "./host.js"
export default component App() {
  source n := 42
  <button onClick={() => { hand(keep, () => n) }}>go</button>
}
```

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action register(read: () => number) { handlers := [...handlers, read] }
  action relay(send: (read: () => number) => void, read: () => number) { send(read) }
  action twice(send: (read: () => number) => void, read: () => number) { relay(send, read) }
  <div>{if open {
    source n := 42
    <button onClick={() => { twice(register, () => n) }}>go</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
import { relay } from "./relay.rx"
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action register(read: () => number) { handlers := [...handlers, read] }
  action wrap(send: (read: () => number) => void, read: () => number) { relay(send, () => read()) }
  <div>{if open {
    source n := 42
    <button onClick={() => { wrap(register, () => n) }}>go</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  <div>{if open {
    source n := 42
    fn reader() {
      source hits := 0
      return () => n + hits
    }
    <button onClick={() => { handlers := [...handlers, reader] }}>go</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action register(read: () => number) { handlers := [...handlers, read] }
  <div>{if open {
    source n := 42
    fn counter() {
      source hits := 0
      action bump() { hits := hits + n }
      return bump
    }
    <button onClick={() => { register(counter) }}>go</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
import { pick, later } from "./relay.rx"
export default component App() {
  source n := 42
  <button onClick={() => { pick()(() => n) }}>go</button>
}
```

```rx
-- reject: REGION_ESCAPE
import { later } from "./barrel.rx"
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  <div>{if open {
    source n := 42
    <button onClick={() => { handlers := [...handlers, later(() => n)] }}>go</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action register(read: () => number) { handlers := [...handlers, read] }
  fn pick() => register
  fn box(x: () => number) => { f: x }
  <div>{if open {
    source n := 42
    <button onClick={() => { let send = pick(); send(() => n) }}>go</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  fn box(x: () => number) => { f: x }
  <div>{if open {
    source n := 42
    <button onClick={() => { handlers := [...handlers, box(() => n).f] }}>go</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
import { relay } from "./relay.rx"
component Child(props: { onRead: (read: () => number) => void }) {
  source k := 7
  <button onClick={() => { relay(props.onRead, () => k) }}>child</button>
}
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action register(read: () => number) { handlers := [...handlers, read] }
  <div>{if open { <Child onRead={register} /> }}</div>
}
```

A local alias preserves an imported relay's contract. The receiver can
also be named by an alias inside a local action.

```rx
-- reject: REGION_ESCAPE
import { relay } from "./relay.rx"
export default component App() {
  source handlers: (() => number)[] := []
  action register(read: () => number) { handlers := [...handlers, read] }
  source open := true
  <div>{if open {
    source n := 42
    <button onClick={() => { let call = relay; call(register, () => n) }}>register</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source handlers: (() => number)[] := []
  action register(read: () => number) { handlers := [...handlers, read] }
  action relay(send: (read: () => number) => void, read: () => number) { let invoke = send; invoke(read) }
  source open := true
  <div>{if open {
    source n := 42
    <button onClick={() => { relay(register, () => n) }}>register</button>
  }}</div>
}
```
