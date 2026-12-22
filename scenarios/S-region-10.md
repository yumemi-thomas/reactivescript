# S-region-10 — a closure kept by what it is passed to

Rules O-3, O-4a. A closure handed to an action, a fn, a closure or a
function prop is stored wherever that callee stores its parameter. The
closure must not capture a name that ends sooner than that place. The
callee's parameter positions are recorded across modules (`keeps([…])` on
an action or fn row, `lends({…})` on a component row), so the verdict is
the same against a body, a barrel or a printed signature.

## Modules

```rx
-- module: ./store.rx
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action apply(read: () => number) { log(read()) }
```

```rx
-- module: ./barrel.rx
export { register, apply } from "./store.rx"
```

```rx
-- module: ./kit.d.rx
export action register(read) keeps([0])
export action apply(read)
```

```rx
-- module: ./child.rx
export component Lender(props: { onRegister: (read: () => number) => void }) {
  source n := 42
  <button onClick={() => { props.onRegister(() => n) }}>register</button>
}
```

## Program

```rx
import { register, apply } from "./barrel.rx"

component Child(props: { onRegister: (read: () => number) => void, onUse: (read: () => number) => void }) {
  source n := 42
  <button onClick={() => { props.onRegister(() => 7); props.onUse(() => n) }}>child</button>
}

export default component App() {
  source handlers: (() => number)[] := []
  source total := 0
  source open := true
  action keep(read: () => number) { handlers := [...handlers, read] }
  action run(read: () => number) { total := total + read() }
  <div>{if open {
    source k := 2
    <button onClick={() => { keep(() => 1); run(() => k); register(() => 3); apply(() => k) }}>local</button>
    <Child onRegister={(read) => { handlers := [...handlers, read] }} onUse={(read) => { total := total + read() }} />
  }}</div>
  <Child onRegister={(read) => { handlers := [...handlers, () => read()] }} onUse={run} />
  <p>{handlers.length} {total}</p>
}
```

Controls: a closure over nothing may be kept anywhere; one that is only
called (`run`, `apply`, `onUse`) is applied, not kept; a `Child` applied at
the root lives as long as `handlers`, so it may lend its own closure there.

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `localchildchild0 0` |
| 1 | handler `keep(() => 1); run(() => 5)` | `localchildchild1 5` |

## Rejected variants

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action register(read: () => number) { handlers := [...handlers, read] }
  <div>{if open {
    source n := 42
    <button onClick={() => { register(() => n) }}>register</button>
  }}</div>
}
```

An action stores its parameter in a source that outlives the branch.

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action keep(read: () => number) { handlers := [...handlers, read] }
  action register(read: () => number) { keep(read) }
  <div>{if open {
    source n := 42
    <button onClick={() => { register(() => n) }}>register</button>
  }}</div>
}
```

Handing the parameter on to an action that keeps it keeps it.

```rx
-- reject: REGION_ESCAPE
fn wrap(f: () => number) => f
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  <div>{if open {
    source n := 42
    <button onClick={() => { handlers := [...handlers, wrap(() => n)] }}>register</button>
  }}</div>
}
```

A fn that returns its parameter: what the call returns is stored.

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  <div>{if open {
    source n := 42
    <button onClick={() => { let add = (r: () => number) => { handlers := [...handlers, r] }; add(() => n) }}>register</button>
  }}</div>
}
```

A named closure keeps its parameter as an action does.

```rx
-- reject: REGION_ESCAPE
import { register } from "./store.rx"
export default component App() {
  source open := true
  <div>{if open {
    source n := 42
    <button onClick={() => { register(() => n) }}>register</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
import { register } from "./barrel.rx"
export default component App() {
  source open := true
  <div>{if open {
    source n := 42
    <button onClick={() => { register(() => n) }}>register</button>
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
import { register } from "./kit.rx"
export default component App() {
  <ul>{for r in [1, 2] {
    source n := r
    <li onClick={() => { register(() => n) }}>{n}</li>
  }}</ul>
}
```

Across modules, through a barrel and against a printed signature alone.

```rx
-- reject: REGION_ESCAPE
component Child(props: { onRegister: (read: () => number) => void }) {
  source n := 42
  <button onClick={() => { props.onRegister(() => n) }}>register</button>
}
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  <div>{if open {
    <Child onRegister={(read) => { handlers := [...handlers, read] }} />
  }}</div>
}
```

A component lends its own closure to a function prop; the function passed
keeps it in a source that outlives the component's place.

```rx
-- reject: REGION_ESCAPE
component Child(props: { onRegister: (read: () => number) => void }) {
  source n := 42
  <button onClick={() => { props.onRegister(() => n) }}>register</button>
}
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action keep(read: () => number) { handlers := [...handlers, read] }
  <div>{if open {
    <Child onRegister={keep} />
  }}</div>
}
```

```rx
-- reject: REGION_ESCAPE
component Child(props: { onRegister: (read: () => number) => void }) {
  source n := 42
  <button onClick={() => { props.onRegister(() => n) }}>register</button>
}
component Middle(props: { onRegister: (read: () => number) => void }) {
  <Child onRegister={props.onRegister} />
}
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  <div>{if open {
    <Middle onRegister={(read) => { handlers := [...handlers, read] }} />
  }}</div>
}
```

A prop handed on lends what its component's child lends.

```rx
-- reject: REGION_ESCAPE
component Child(props: { onRegister: (read: () => number) => void }) {
  source n := 42
  action register(read: () => number) { props.onRegister(read) }
  <button onClick={() => { register(() => n) }}>register</button>
}
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  <div>{if open {
    <Child onRegister={(read) => { handlers := [...handlers, read] }} />
  }}</div>
}
```

A component's action hands its parameter to a function prop that keeps it
outside the component's place.

```rx
-- reject: REGION_ESCAPE
import { Lender } from "./child.rx"
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  <div>{if open {
    <Lender onRegister={(read) => { handlers := [...handlers, read] }} />
  }}</div>
}
```

An imported component's lending is in its signature.

```rx
-- reject: REGION_ESCAPE
component Child({ onRegister }: { onRegister: (read: () => number) => void }) {
  source n := 42
  <button onClick={() => { onRegister(() => n) }}>register</button>
}
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  <div>{if open {
    <Child onRegister={(read) => { handlers := [...handlers, read] }} />
  }}</div>
}
```

A destructured prop is the prop.

```rx
-- reject: REGION_ESCAPE
fn createRegistry() {
  source hs: (() => number)[] := []
  action register(read: () => number) { hs := [...hs, read] }
  { register, count: () => hs.length }
}
export default component App() {
  reg = createRegistry()
  source open := true
  <div>{if open {
    source n := 42
    <button onClick={() => { reg.register(() => n) }}>register</button>
  }}</div>
}
```

An instance keeps what its action is given for as long as the instance
lives: here, longer than the branch (`value({… "keeps":[0] …})` on the
fn's row).

```rx
-- reject: REGION_ESCAPE
source everyone: (() => number)[] := []
fn createLeaky() {
  action register(read: () => number) { everyone := [...everyone, read] }
  { register }
}
export default component App() {
  source open := true
  <div>{if open {
    reg = createLeaky()
    source n := 42
    <button onClick={() => { reg.register(() => n) }}>register</button>
  }}</div>
}
```

Kept beyond its instance (`"escapes"`): as long as the module.

```rx
-- accept
-- advice: none
fn createRegistry() {
  source hs: (() => number)[] := []
  action register(read: () => number) { hs := [...hs, read] }
  { register, count: () => hs.length }
}
export default component App() {
  source open := true
  <div>{if open {
    reg = createRegistry()
    source n := 42
    <button onClick={() => { reg.register(() => n) }}>{reg.count()}</button>
  }}</div>
}
```

An instance made in the same branch ends with it.

```rx
-- accept
-- advice: none
import { register } from "./kit.rx"
export default component App() {
  source handlers: (() => number)[] := []
  source open := true
  action keep(read: () => number) { handlers := [...handlers, read] }
  <div>{if open {
    source n := 42
    <button onClick={() => { keep(() => 2); register(() => 3) }}>{n}</button>
  }}</div>
}
```

Closures over nothing that ends sooner are kept anywhere.

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source stash: (() => void)[] := []
  source rows := [1, 2]
  <ul>{for r in rows {
    source hits := 0
    action bump() { hits := hits + 1 }
    <li onClick={() => { stash := [...stash, bump] }}>{hits}</li>
  }}</ul>
}
```

A named action is a closure over what its body names (O-3): a row's
action stored in the component's source outlives the row. Before
2026-12-12 only closures written in place and closures bound to a name
(`f = () => …`) were followed; a declared action or fn was not.

```rx
-- reject: REGION_ESCAPE
export default component App() {
  source stash: (() => number)[] := []
  action store(f: () => number) { stash := [...stash, f] }
  source rows := [1, 2]
  <ul>{for r in rows {
    source hits := 0
    fn current() => hits
    <li onClick={() => { store(current) }}>{hits}</li>
  }}</ul>
}
```

The same for a local fn handed to an action that keeps it (O-4a).

```rx
-- accept
-- advice: none
component Hit(props: { onHit: () => void }) {
  <button onClick={props.onHit}>hit</button>
}
export default component App() {
  source rows := [1, 2]
  <ul>{for r in rows {
    source hits := 0
    action bump() { hits := hits + 1 }
    fn current() => hits
    <li onClick={bump}>{current()} <Hit onHit={bump} /></li>
  }}</ul>
}
```

A row's action given to its own elements and to a child inside the row
ends with the row: nothing keeps it longer.
