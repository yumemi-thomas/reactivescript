# S-module-56 — generic and recursive host contracts

An instantiated alias supplies the same restrictions as its inline body.
A recursive path can be selected after a function has crossed a barrel.

## Modules

```rx
-- module: ./host.d.rx
export type Box<T> = { T: string; content: T; tag: "T" }
export type Task<T> = () => Promise<T>
export type Command = (n: number) => void
export type Pair<A, B = A> = { first: A; second: B }
export interface Node<T> { read(): number; advance(): Node<T>; entry: Box<T>; next?: Node<T> }
export type Options<T> = { run: T; next?: Options<T> }
export interface Branch<T> { left?: Branch<T>; right?: Branch<T>; apply: T; read(): number }
export type Hooks<T = () => void> = { close: T }
export type Forest<T> = { children: Forest<T>[]; callbacks: [number, T] }
export pure fn register(items: Forest<Command>): number
export pure fn hooks(): Hooks
export pure fn branch(): Branch<Command>
export pure fn bounded<F extends Command>(fnArg: F): number
export pure fn handle<T extends Options<Command>>(options: T): number
export pure fn visit(tree: Branch<Command>): number
export pure fn tree(): Node<Command>
export pure fn pair(): Pair<Box<Command>>
export pure fn run(options: Options<Command>): number
export pure fn fetchValue(): Promise<string>
export pure fn consume(job: Task<string>): number
```

```rx
-- module: ./wrapper.rx
import { tree, run } from "./host"
export fn createTree() => tree()
export fn forward(options) => run(options)
```

```rx
-- module: ./index.rx
export { createTree, forward } from "./wrapper"
```

## Program

```rx
import { createTree } from "./index"
import { consume, fetchValue } from "./host"
node = createTree()
n = node.read()
status = consume(fetchValue)
action clear() { node.entry.content(1) }
```

## Rejected variants

```rx
-- reject: IO_IN_REACTIVE
import { createTree } from "./index"
node = createTree()
bad = node.entry.content(1)
```

```rx
-- reject: IO_IN_REACTIVE
import { createTree } from "./index"
node = createTree()
child = node.next.next.next.next
clear = child.entry.content
bad = clear(1)
```

```rx
-- reject: IO_IN_REACTIVE
import { pair } from "./host"
p = pair()
bad = p.second.content(2)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { forward } from "./index"
source n := 0
action change(value: number) { n := value }
bad = forward({ run: change })
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { forward } from "./index"
source n := 0
action change(value: number) { n := value }
fn read(value: number) => value
bad = forward({ run: read, next: { run: read, next: { run: change } } })
```

```rx
-- accept
import { createTree } from "./index"
node = createTree()
ok = node.next.next.read()
```

```rx
-- reject: IO_IN_REACTIVE
import { branch } from "./host"
root = branch()
bad = root.left.right.right.left.apply(1)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { bounded } from "./host"
source n := 0
action change(value: number) { n := value }
bad = bounded(change)
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { handle } from "./host"
source n := 0
action change(value: number) { n := value }
bad = handle({ run: change })
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { visit } from "./host"
source n := 0
action change(value: number) { n := value }
fn read(value: number) => value
bad = visit({ apply: read, right: { apply: read, left: { apply: change } } })
```

```rx
-- accept
import { visit } from "./host"
source n := 0
action change(value: number) { n := value }
fn read(value: number) => value
ok = visit({ apply: read, other: { apply: change } })
```

```rx
-- reject: IO_IN_REACTIVE
import { hooks } from "./host"
h = hooks()
bad = h.close()
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { register } from "./host"
source n := 0
action change(value: number) { n := value }
fn read(value: number) => value
bad = register({ callbacks: [0, read], children: [{ callbacks: [0, change], children: [] }] })
```

```rx
-- reject: IO_IN_REACTIVE
import { createTree } from "./index"
node = createTree()
child = node.advance()
leaf = child.next.advance()
bad = leaf.entry.content(1)
```
