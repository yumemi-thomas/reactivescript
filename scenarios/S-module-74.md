# S-module-74 — a project that accepts draft refusals as advice

Rules: MO-8l, E-10, IO-2, W-2.

A refusal that rests only on a generated draft's undecided default (an io
fn, a callback not `handler`, a value parameter, a component rendered under
a root of its own) is refused by default, as the same row a person wrote
would be, and its message names the draft and the question (S-module-26,
S-module-73). A project may choose otherwise, in writing: its package.json
says `"reactivescript": { "drafts": "advice" }`, and each such refusal is
then `DRAFT_UNDECIDED` advice that names that file (revised 2026-12-14
after the misuse benchmark's review). `rxc check` counts the refusals it
accepted on its result line (`--drafts=advice|refuse` overrides the file).

The choice never reaches a ground that holds whatever the draft decides: a
write, a read that changes whatever the draft's call is, a dropped
rejection the project declared. Every ground of a refusal is weighed, and
the refusal is the draft's only when none is proven.

## Modules

```json
-- module: ./package.json
{ "name": "drafts-advice", "reactivescript": { "drafts": "advice" } }
```

```rx
-- module: ./node_modules/.rx-types/@demo/shell.d.rx
//@ generated from @demo/shell's types (MO-8l)
export fn label(text: string): string
export fn onTick(cb: () => void): () => void
```

```rx
-- module: ./ids.d.rx
//@ generated ./ids.js (rx-declare, MO-8l)
export fn getId(): string
```

```rx
-- module: ./box.d.rx
export fn makeBox(v: string): { v: string } instantiates
```

## Program

```rx
import { label } from "@demo/shell"
export default component App() {
  source name := "Ann"
  shown = label(name)
  <p>{shown}</p>
}
```

## Rejected variants

```rx
-- reject: SNAPSHOT_ARGUMENT
import { getId } from "./ids.js"
import { makeBox } from "./box.js"
export default component App() {
  source n := "a"
  id = getId()
  box = makeBox(id + n)
  <p onClick={() => { n := "b" }}>{box.v}</p>
}
```

`n` is a source: `makeBox`'s value parameter snapshots it whatever the
draft of `ids.js` decides about `getId`. The draft's undecided `id` is a
second ground, and it does not hide the first (the review's finding: the
first read used to decide, so `id + n` was advice and `n + id` refused).

```rx
-- reject: SNAPSHOT_ARGUMENT
import { getId } from "./ids.js"
import { makeBox } from "./box.js"
export default component App() {
  source n := "a"
  id = getId()
  box = makeBox(n + id)
  <p onClick={() => { n := "b" }}>{box.v}</p>
}
```

```rx
-- reject: MUTATION_IN_PLACE
import { label } from "@demo/shell"
export default component App() {
  source names := ["Ann", "Bo"]
  shown = label(names.reverse().join(", "))
  <p>{shown}</p>
}
```

Reversing a source's array in place while the view computes is refused
whatever any draft says; only the io of `label` is the draft's (advice).

```rx
-- accept
-- advice: DRAFT_UNDECIDED
-- advice: DRAFT_UNDECIDED
import { getId } from "./ids.js"
import { makeBox } from "./box.js"
export default component App() {
  source n := "a"
  id = getId()
  box = makeBox(id)
  <p onClick={() => { n := "b" }}>{box.v}{n}</p>
}
```

Every ground rests on the draft of `ids.js` (whether `getId` writes, and
whether it makes `id` once): two pieces of advice.

```rx
-- accept
-- advice: DRAFT_UNDECIDED
-- advice: DRAFT_UNDECIDED
import { onTick } from "@demo/shell"
export default component App() {
  source n := 0
  action tick() { n := n + 1 }
  stop = onTick(() => { tick() })
  <p>{n}</p>
}
```
