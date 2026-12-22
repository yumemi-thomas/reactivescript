# S-infer-14 — a pending reader in another module (G6 across modules)

Rules: AC-1h, AC-1, H-10, W-6, MO-3.

## Modules

```rx
-- module: ./user.rx
export component U(props: { id: number; label: string }) {
  user = await fetch(`u${props.id}`) catch (e) => "err"
  <b>{user}{props.label}</b>
}
```

```rx
-- module: ./wrap.rx
import { U } from "./user"
export component W(props: { n: number }) { <U id={props.n} label="" /> }
```

```rx
-- module: ./barrel.rx
export { U } from "./user"
export { W } from "./wrap"
export { load, Caption } from "./load"
```

```rx
-- module: ./fields.rx
export component Fields(props: { form: { a: number; b: number; c: number } }) {
  user = await fetch(`u${props.form.a + props.form.c}`) catch (e) => "err"
  <b>{user}</b>
}
```

```rx
-- module: ./forward.rx
import { Fields } from "./fields"
export component Forward(props: { row: { a: number; b: number; c: number } }) {
  <Fields form={props.row} />
}
```

```rx
-- module: ./viewed.rx
export component Viewed(props: { form: { a: number; b: number } }) {
  <b title={await fetch(`v${props.form.a}`) catch (e) => "err"}>v</b>
}
```

```rx
-- module: ./load.rx
export component Caption(p: { label: (id: number) => string }) { <b>{p.label(1)}</b> }
export fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
```

## Program

```rx
import { W } from "./barrel"
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <W n={id} /> }} {id} {plain}
  </p>
}
```

`U`'s pending `user` reads `props.id`; `W` feeds it its own `props.n`.
Each signature says so: `U`'s `.d.rx` row ends `pends([["id","user"]])`,
and `W`'s `pends([["n","U's user"]])`. So a write to `id`, fed to `W`
here, holds the change it is in until `user` settles, as in S-infer-13
where everything is in one module.

## Frames

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1 0`       |
| 1       | resolve "u1" "a"              | `a 1 0`       |
| 2       | handler `id := v => v + 1`    | `a 1 0`       |
| 3       | handler `id := v => v + 1`    | `a 1 0`       |
| 4       | resolve "u2" "b"              | `a 1 0`       |
| 5       | resolve "u3" "c"              | `c 3 0`       |
| 6       | handler `plain := plain + 1`  | `c 3 1`       |
| 7       | handler `plain := plain + 1`  | `c 3 2`       |

## Variant imported fn call in the view

`load`'s signature says `pending`, so `{load(id)}` is an equation the view
makes (07 §3): both lowerings lift the imported call to its own memo, as
for a local `fn` (S-infer-13 "Variant fn call in the view").

```rx
import { load } from "./load"
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <b>{load(id)}</b> }} {id} {plain}
  </p>
}
```

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1 0`       |
| 1       | resolve "u1" "a"              | `a 1 0`       |
| 2       | handler `id := v => v + 1`    | `a 1 0`       |
| 3       | handler `id := v => v + 1`    | `a 1 0`       |
| 4       | resolve "u2" "b"              | `a 1 0`       |
| 5       | reject "u3" "x"               | `err 3 0`     |
| 6       | handler `plain := plain + 1`  | `err 3 1`     |

## Rejected variants

The direct loss, through the wrapper and the barrel:

```rx
-- reject: LOST_UPDATE
import { W } from "./barrel"
export default component App() {
  source id := 1
  <p>
    {loading fallback { <i>…</i> } { <W n={id} /> }} {id}
    <button onClick={() => { id := id + 1 }}>go</button>
  </p>
}
```

The second plain increment in a held run, through the imported reader:

```rx
-- reject: LOST_UPDATE
import { U } from "./user"
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <U id={id} label="" /> }} {id} {plain}
    <button onClick={() => { id := v => v + 1; plain := plain + 1 }}>go</button>
  </p>
}
```

A wrapper in this module around the imported reader:

```rx
-- reject: LOST_UPDATE
import { U } from "./barrel"
component Here(props: { k: number }) { <U id={props.k} label="" /> }
export default component App() {
  source id := 1
  <p>
    {loading fallback { <i>…</i> } { <Here k={id} /> }} {id}
    <button onClick={() => { id := id + 1 }}>go</button>
  </p>
}
```

### Accepted variants

Functional writes compose with the held value (W-6):

```rx
-- accept
import { W } from "./barrel"
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <W n={id} /> }} {id} {plain}
    <button onClick={() => { id := v => v + 1; plain := v => v + 1 }}>go</button>
  </p>
}
```

A prop no pending equation reads, and a run that writes no source a
pending equation reads:

```rx
-- accept
import { U } from "./barrel"
export default component App() {
  source id := 1
  source other := 0
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <U id={id} label={`${other}`} /> }} {id} {plain}
    <button onClick={() => { other := other + 1 }}>o</button>
    <button onClick={() => { plain := plain + 1 }}>p</button>
  </p>
}
```

### Field paths through an imported wrapper

Both `row.a` and `row.c` feed the pending equation. Writing `row.b` alone
does not start work. A write to either input holds every write in its run.

```rx
-- accept
import { Forward } from "./forward"
export default component App() {
  source form := { a: 1, b: 2, c: 3 }
  <div>
    {loading fallback { <i>…</i> } { <Forward row={form} /> }}
    <button onClick={() => { form.b := form.b + 1 }}>go</button>
  </div>
}
```

```rx
-- reject: LOST_UPDATE
import { Forward } from "./forward"
export default component App() {
  source form := { a: 1, b: 2, c: 3 }
  <div>
    {loading fallback { <i>…</i> } { <Forward row={form} /> }}
    <button onClick={() => { form.a := form.a + 1 }}>go</button>
  </div>
}
```

```rx
-- reject: LOST_UPDATE
import { Forward } from "./forward"
export default component App() {
  source form := { a: 1, b: 2, c: 3 }
  <div>
    {loading fallback { <i>…</i> } { <Forward row={form} /> }}
    <button onClick={() => { form.c := form.c + 1 }}>go</button>
  </div>
}
```

```rx
-- reject: LOST_UPDATE
import { Forward } from "./forward"
export default component App() {
  source form := { a: 1, b: 2, c: 3 }
  <div>
    {loading fallback { <i>…</i> } { <Forward row={form} /> }}
    <button onClick={() => { form.a := 2; form.b := form.b + 1 }}>go</button>
  </div>
}
```

### A view read in another module

`Viewed` awaits in an attribute, not in an equation: its signature row
ends `pends([["form","{await …} (line 2)","a"]])`, so a write to
`form.a` here holds its run, and a write to `form.b` alone does not.

```rx
-- reject: LOST_UPDATE
import { Viewed } from "./viewed"
export default component App() {
  source form := { a: 1, b: 2 }
  <div>
    {loading fallback { <i>…</i> } { <Viewed form={form} /> }}
    <button onClick={() => { form.a := form.a + 1 }}>go</button>
  </div>
}
```

```rx
-- accept
import { Viewed } from "./viewed"
export default component App() {
  source form := { a: 1, b: 2 }
  <div>
    {loading fallback { <i>…</i> } { <Viewed form={form} /> }}
    <button onClick={() => { form.b := form.b + 1 }}>go</button>
  </div>
}
```

### A fn in another module that answers later

`load`'s signature says `pending`: an equation calling it is pending.

```rx
-- reject: LOST_UPDATE
import { load } from "./load"
export default component App() {
  source id := 1
  u = load(id)
  <div>
    {loading fallback { <i>…</i> } { <b>{u}</b> }}
    <button onClick={() => { id := id + 1 }}>go</button>
  </div>
}
```

```rx
-- accept
import { load } from "./load"
export default component App() {
  source id := 1
  u = load(id)
  <div>
    {loading fallback { <i>…</i> } { <b>{u}</b> }}
    <button onClick={() => { id := v => v + 1 }}>go</button>
  </div>
}
```

The same call read in the view:

```rx
-- reject: LOST_UPDATE
import { load } from "./load"
export default component App() {
  source id := 1
  <div>
    {loading fallback { <i>…</i> } { <b>{load(id)}</b> }}
    <button onClick={() => { id := id + 1 }}>go</button>
  </div>
}
```

The imported call where no lowering can lift it (07 §3,
`LATER_NOT_LIFTED`): its signature says `pending`, so inside a closure, or
used in a local `fn` body, its promise would be the value:

```rx
-- reject: LATER_NOT_LIFTED
import { load } from "./load"
export default component App() {
  source ids := [1, 2]
  <ul>{loading fallback { <i>…</i> } { {for t in ids.map(x => load(x)) { <li>{t}</li> }} }}</ul>
}
```

```rx
-- reject: LATER_NOT_LIFTED
import { load } from "./load"
fn shout(id: number) { load(id).toUpperCase() }
export default component App() {
  source id := 1
  <p>{loading fallback { <i>…</i> } { <b>{shout(id)}</b> }}</p>
}
```

Handed as a value, through the barrel or an alias: `ids.map(load)` is the
closure `x => load(x)` (2026-12-13, it rendered `{}` per item before):

```rx
-- reject: LATER_NOT_LIFTED
import { load } from "./barrel"
export default component App() {
  source ids := [1, 2]
  <p>{loading fallback { <i>…</i> } { <b>{ids.map(load)}</b> }}</p>
}
```

```rx
-- reject: LATER_NOT_LIFTED
import { load } from "./load"
export default component App() {
  source ids := [1, 2]
  get = load
  us = ids.map(get)
  <p>{loading fallback { <i>…</i> } { <b>{us}</b> }}</p>
}
```

A direct view read of a callback needs a synchronous answer even when
the component comes from a barrel and another component forwards the prop.

```rx
-- reject: LATER_NOT_LIFTED
import { Caption, load } from "./barrel"
component Row(p: { name: (id: number) => string }) { <Caption label={p.name} /> }
export default component App() {
  <Row name={load} />
}
```

```rx
-- reject: LATER_NOT_LIFTED
import { Caption, load } from "./barrel"
export default component App() {
  names = { get: load }
  <Caption label={names.get} />
}
```

```rx
-- accept
import { Caption } from "./barrel"
export default component App() {
  <Caption label={x => "ok"} />
}
```
