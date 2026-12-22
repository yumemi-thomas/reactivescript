# S-infer-13 — a write a pending reader holds (G6)

Rules: AC-1h, AC-1, H-10, W-6.

## Program

```rx
component U(props: { id: number }) {
  user = await fetch(`u${props.id}`) catch (e) => "err"
  <b>{user}</b>
}
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <U id={id} /> }} {id} {plain}
  </p>
}
```

`user` is pending and reads `props.id`, which is `id`: a write to `id`
starts work that holds the change it is in until `user` settles (AC-1).
A functional write composes with the held value (W-6), so two quick
writes ask for `u2` and then `u3`. `plain` has no pending reader: its
writes land at once.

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

## Variant a callback whose result the component awaits

```rx
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
component Item(props: { cb: (x: number) => Promise<string> }) {
  <b>{await props.cb(1) catch (e) => "err"}</b>
}
export default component App() {
  <p>{loading fallback { <i>…</i> } { <Item cb={x => load(x)} /> }}</p>
}
```

| instant | action           | frame |
| ------- | ---------------- | ----- |
| 0       | mount            | `…`   |
| 1       | resolve "u1" "a" | `a`   |

## Variant view read

```rx
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <b>{await fetch(`u${id}`) catch (e) => "err"}</b> }} {id} {plain}
  </p>
}
```

An `await` in the view (a `{…}` read, an attribute, an `if` or `for`
head) is an equation the view makes, pending the same way: measured on
solid-js 2.0.5 (2026-12-13), `id := id + 1` twice gives `b 2 0` and `u3`
is never asked, and `id := v => v + 1; plain := plain + 1` twice leaves
`plain` at 1. The functional writes compose, and the superseded answer
`u2` releases nothing: the view's equation asks on the in-flight `id`
(H-3: an equation is never served), so the change waits for `u3` exactly
as in the main program (measured on solid-js 2.0.5, 2026-12-13, oracle
and compiled):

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

## Variant fn call

```rx
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source id := 1
  source plain := 0
  u = load(id)
  <p>
    {loading fallback { <i>…</i> } { <b>{u}</b> }} {id} {plain}
  </p>
}
```

A call to a `fn` whose own body awaits starts the same work: measured on
solid-js 2.0.5 (2026-12-13), `id := id + 1` twice gives `b 2 0` and `u3`
is never asked, also when `load` reads `id` by closure instead of by
argument; `id := v => v + 1; plain := plain + 1` twice leaves `plain` at 1.
The functional writes compose, and the superseded `u2` releases nothing:

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1 0`       |
| 1       | resolve "u1" "a"              | `a 1 0`       |
| 2       | handler `id := v => v + 1`    | `a 1 0`       |
| 3       | handler `id := v => v + 1`    | `a 1 0`       |
| 4       | resolve "u2" "b"              | `a 1 0`       |
| 5       | resolve "u3" "c"              | `c 3 0`       |
| 6       | handler `plain := plain + 1`  | `c 3 1`       |

## Variant fn call in the view

The same call written in the view (`{load(id)}`, 07 §3) is an equation the
view makes: the lowerings lift it to a memo of its own, as they do an
`await` written there. Before 2026-12-13 both rendered the call's promise
(`{} 1 0`); parked as OPEN-infer-13-view-call.

```rx
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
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
| 5       | resolve "u3" "c"              | `c 3 0`       |
| 6       | handler `plain := plain + 1`  | `c 3 1`       |

## Variant fn call in a provision

A provision is an equation the block makes (07 §3): the call inside its
record is lifted to a flight of its own, as in the view. Before
2026-12-13 the checker did not mark provisions, so the record carried the
call's promise.

```rx
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
context Who: any
component Show() {
  w = use Who
  <b>{w.name}</b>
}
export default component App() {
  source id := 1
  source plain := 0
  provide Who = { name: load(id) }
  <p>
    {loading fallback { <i>…</i> } { <Show /> }} {id} {plain}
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
| 5       | resolve "u3" "c"              | `c 3 0`       |
| 6       | handler `plain := plain + 1`  | `c 3 1`       |

## Variant fn call in the view, stale rejection

A superseded call that fails releases nothing either.

```rx
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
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
| 4       | reject "u2" "x"               | `a 1 0`       |
| 5       | reject "u3" "x"               | `err 3 0`     |

## Variant fn call in the view, failure under errored

The `fn` does not catch: a call's failure is a value's (R-f-4), so it is
shown under `errored` around the read. The superseded `u2` failing
releases nothing; the current `u3` failing shows the fallback.

```rx
fn load(id: number) { await fetch(`u${id}`) }
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {errored fallback(e) { <i>err</i> } { {loading fallback { <i>…</i> } { <b>{load(id)}</b> }} }} {id} {plain}
  </p>
}
```

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1 0`       |
| 1       | resolve "u1" "a"              | `a 1 0`       |
| 2       | handler `id := v => v + 1`    | `a 1 0`       |
| 3       | handler `id := v => v + 1`    | `a 1 0`       |
| 4       | reject "u2" "x"               | `a 1 0`       |
| 5       | reject "u3" "x"               | `err 3 0`     |

## Variant fn call in the view, nested beside a direct read

The call inside a template is lifted on its own; the direct read of `id`
beside it is served (H-3), and `id` is asked once per value.

```rx
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <b>{`${id}:${load(id)}!`}</b> }} {id} {plain}
  </p>
}
```

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1 0`       |
| 1       | resolve "u1" "a"              | `1:a! 1 0`    |
| 2       | handler `id := v => v + 1`    | `1:a! 1 0`    |
| 3       | handler `plain := v => v + 1` | `1:a! 1 1`    |
| 4       | handler `id := v => v + 1`    | `1:a! 1 1`    |
| 5       | resolve "u2" "b"              | `1:a! 1 1`    |
| 6       | resolve "u3" "c"              | `3:c! 3 1`    |

## Variant fn call in the view, nested in another

A call that answers later as the argument of another: each is lifted on
its own, the inner first, so the outer asks with the inner's answer
(2026-12-13: both emitters made the outer memo first, and it was asked
with the inner call's promise, `n[object Promise]`).

```rx
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
fn name(key: string) { await fetch(`n${key}`) catch (e) => "err" }
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <b>{name(load(id))}</b> }} {id} {plain}
  </p>
}
```

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1 0`       |
| 1       | resolve "u1" "a"              | `… 1 0`       |
| 2       | resolve "na" "A"              | `A 1 0`       |
| 3       | handler `id := v => v + 1`    | `A 1 0`       |
| 4       | resolve "u2" "b"              | `A 1 0`       |
| 5       | resolve "nb" "B"              | `B 2 0`       |
| 6       | handler `plain := plain + 1`  | `B 2 1`       |

## Variant fn call in an attribute

```rx
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <b title={load(id)}>{plain}</b> }} {id}
  </p>
}
```

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1`         |
| 1       | resolve "u1" "a"              | `0 1`         |
| 2       | handler `id := v => v + 1`    | `0 1`         |
| 3       | handler `id := v => v + 1`    | `0 1`         |
| 4       | resolve "u2" "b"              | `0 1`         |
| 5       | resolve "u3" "c"              | `0 3`         |
| 6       | handler `plain := v => v + 1` | `1 3`         |

## Variant fn call in an if head, guarded

The call sits behind `&&`: while `go` is false it is not asked (E-11); once
asked, a re-asked head keeps its branch and holds the change.

```rx
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source id := 1
  source go := false
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { {if go && load(id) == "a" { <b>A</b> } else { <b>N</b> }} }} {id} {plain}
  </p>
}
```

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `N 1 0`       |
| 1       | handler `go := true`          | `N 1 0`       |
| 2       | resolve "u1" "a"              | `A 1 0`       |
| 3       | handler `id := v => v + 1`    | `A 1 0`       |
| 4       | handler `plain := v => v + 1` | `A 1 1`       |
| 5       | resolve "u2" "c"              | `N 2 1`       |

## Variant equation, call not its result

A call that answers later inside an equation's expression, not as its
result, is lifted the same way (07 §3): the equation waits for it instead
of computing on its promise.

```rx
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source id := 1
  source plain := 0
  u = `${load(id)}!`
  <p>
    {loading fallback { <i>…</i> } { <b>{u}</b> }} {id} {plain}
  </p>
}
```

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1 0`       |
| 1       | resolve "u1" "a"              | `a! 1 0`      |
| 2       | handler `id := v => v + 1`    | `a! 1 0`      |
| 3       | handler `id := v => v + 1`    | `a! 1 0`      |
| 4       | resolve "u2" "b"              | `a! 1 0`      |
| 5       | resolve "u3" "c"              | `c! 3 0`      |

## Variant sync fn call in the view

A `fn` that does not await is a plain read: nothing is lifted and a write
commits on its instant, functional or not.

```rx
fn twice(n: number) { n * 2 }
export default component App() {
  source id := 1
  <p>{twice(id)} {id}</p>
}
```

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `2 1`         |
| 1       | handler `id := id + 1`        | `4 2`         |
| 2       | handler `id := v => v + 1`    | `6 3`         |

## Variant view read, stale rejection

A superseded question that fails is as stale as one that answers: the
change still waits for `u3`.

```rx
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <b>{await fetch(`u${id}`) catch (e) => "err"}</b> }} {id} {plain}
  </p>
}
```

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1 0`       |
| 1       | resolve "u1" "a"              | `a 1 0`       |
| 2       | handler `id := v => v + 1`    | `a 1 0`       |
| 3       | handler `id := v => v + 1`    | `a 1 0`       |
| 4       | reject "u2" "x"               | `a 1 0`       |
| 5       | resolve "u3" "c"              | `c 3 0`       |

## Variant view read, current failure

The current question's failure is its answer (R-f-4): it releases the
change with the `catch` value; the stale `u2` before it releases nothing.

```rx
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <b>{await fetch(`u${id}`) catch (e) => "err"}</b> }} {id} {plain}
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

## Variant view read, answers out of order

`u3` lands first and commits the change; the late `u2` is read by no one.

```rx
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <b>{await fetch(`u${id}`) catch (e) => "err"}</b> }} {id} {plain}
  </p>
}
```

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1 0`       |
| 1       | resolve "u1" "a"              | `a 1 0`       |
| 2       | handler `id := v => v + 1`    | `a 1 0`       |
| 3       | handler `id := v => v + 1`    | `a 1 0`       |
| 4       | resolve "u3" "c"              | `c 3 0`       |
| 5       | resolve "u2" "b"              | `c 3 0`       |

## Variant view read, independent work

A write the held equation does not read commits on its own instant, and
the stale `u2` landing between them releases nothing (H-3a).

```rx
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <b>{await fetch(`u${id}`) catch (e) => "err"}</b> }} {id} {plain}
  </p>
}
```

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1 0`       |
| 1       | resolve "u1" "a"              | `a 1 0`       |
| 2       | handler `id := v => v + 1`    | `a 1 0`       |
| 3       | handler `id := v => v + 1`    | `a 1 0`       |
| 4       | handler `plain := v => v + 1` | `a 1 1`       |
| 5       | resolve "u2" "b"              | `a 1 1`       |
| 6       | handler `plain := v => v + 1` | `a 1 2`       |
| 7       | resolve "u3" "c"              | `c 3 2`       |

## Variant view read, later update

After the change commits, the next write is held by the next question.

```rx
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <b>{await fetch(`u${id}`) catch (e) => "err"}</b> }} {id} {plain}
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
| 5       | resolve "u3" "c"              | `c 3 0`       |
| 6       | handler `id := v => v + 1`    | `c 3 0`       |
| 7       | resolve "u4" "d"              | `d 4 0`       |
| 8       | handler `plain := v => v + 1` | `d 4 1`       |

## Variant view read beside a direct read

The direct read of `id` in the same `{…}` is served (H-3) and shows `1`
while the `await` beside it asks on the in-flight `id`.

```rx
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <b>{`${id}:${await fetch(`u${id}`) catch (e) => "err"}`}</b> }} {id} {plain}
  </p>
}
```

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1 0`       |
| 1       | resolve "u1" "a"              | `1:a 1 0`     |
| 2       | handler `id := v => v + 1`    | `1:a 1 0`     |
| 3       | handler `id := v => v + 1`    | `1:a 1 0`     |
| 4       | resolve "u2" "b"              | `1:a 1 0`     |
| 5       | resolve "u3" "c"              | `3:c 3 0`     |

## Variant view read in an attribute

A pending attribute is a pending reader of the view though the frame does
not show it: the mount waits under the fallback and the change is held.

```rx
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <b title={await fetch(`u${id}`) catch (e) => "err"}>{plain}</b> }} {id}
  </p>
}
```

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1`         |
| 1       | resolve "u1" "a"              | `0 1`         |
| 2       | handler `id := v => v + 1`    | `0 1`         |
| 3       | handler `id := v => v + 1`    | `0 1`         |
| 4       | resolve "u2" "b"              | `0 1`         |
| 5       | resolve "u3" "c"              | `0 3`         |
| 6       | handler `plain := v => v + 1` | `1 3`         |

## Variant view read in an if head

A re-asked condition keeps its branch and holds the change (H-4), as a
pending `for` head does; a write it does not read commits beside it.

```rx
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { {if (await fetch(`u${id}`) catch (e) => "err") == "a" { <b>A</b> } else { <b>N</b> }} }} {id} {plain}
  </p>
}
```

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1 0`       |
| 1       | resolve "u1" "a"              | `A 1 0`       |
| 2       | handler `id := v => v + 1`    | `A 1 0`       |
| 3       | handler `id := v => v + 1`    | `A 1 0`       |
| 4       | resolve "u2" "a"              | `A 1 0`       |
| 5       | handler `plain := v => v + 1` | `A 1 1`       |
| 6       | resolve "u3" "c"              | `N 3 1`       |

## Variant view read through a prop

The `await` in the view of a component fed `id`:

```rx
component U(props: { id: number }) {
  <b>{await fetch(`u${props.id}`) catch (e) => "err"}</b>
}
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <U id={id} /> }} {id} {plain}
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
| 5       | resolve "u3" "c"              | `c 3 0`       |

## Variant equation, answers out of order

The main program: `u3` first, then the stale `u2`.

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 4       | resolve "u3" "c"              | `c 3 0`       |
| 5       | resolve "u2" "b"              | `c 3 0`       |

## Variant equation, independent work

The main program: `plain` is not held by the pending `user`.

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 4       | handler `plain := v => v + 1` | `a 1 1`       |
| 5       | resolve "u2" "b"              | `a 1 1`       |
| 6       | reject "u3" "x"               | `err 3 1`     |

## Rejected variants

Measured with the compiled program on solid-js 2.0.5 (2026-12-13): a run
that writes a source a pending equation reads (directly, through
equations, or through the props of a component applied in this module)
starts work that holds every write of the run until the equation
settles, exactly like a run that launches an action that awaits (AC-1h).
A read-modify-write in such a run reads the committed value (H-10).

Calls that answer later where no lowering can lift them (07 §3,
`LATER_NOT_LIFTED`, 2026-12-13). Before, each rendered or used the
call's promise silently (`{}` per item, `[object Promise]1`). Inside a
closure of a view read, an equation, an effect's input, a provision or a
`fn` body (`xs.map(x => load(x))`), the closure runs once per call with no
flight to lift:

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source ids := [1, 2]
  <p>{loading fallback { <i>…</i> } { <b>{ids.map(x => load(x))}</b> }}</p>
}
```

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source ids := [1, 2]
  <ul>{loading fallback { <i>…</i> } { {for x in ids.map(i => load(i)) { <li>{x}</li> }} }}</ul>
}
```

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source ids := [1, 2]
  source n := 0
  effect (ids.map(i => load(i))) { n := 1 }
  <p>{n}</p>
}
```

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
fn all(xs: number[]) { xs.map(x => load(x)) }
export default component App() {
  source ids := [1, 2]
  <p>{all(ids)}</p>
}
```

A `fn` body is not an equation: a call there is passed on as the fn's
answer (its tail, an `if` branch, the right of `&&`, `||`, `??`), which
its callers lift, or it is used, and the use sees the promise:

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
fn plus(id: number) { load(id) + 1 }
export default component App() {
  source id := 1
  <p>{loading fallback { <i>…</i> } { <b>{plus(id)}</b> }}</p>
}
```

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
fn a(id: number) { load(id) }
fn b(id: number) { `${a(id)}!` }
export default component App() {
  source id := 1
  <p>{loading fallback { <i>…</i> } { <b>{b(id)}</b> }}</p>
}
```

An `await` of a `fn` body's own is lowered only as the fn's answer (its
last step, an `if` branch, the operand of a `catch`); one the body uses
(an operand, `&&`'s right) is refused (2026-12-13: both checkers accepted
it and both emitters threw "`await` outside an equation's result position
is not lowered yet"):

```rx
-- reject: LATER_NOT_LIFTED
fn shout(id: number) { (await fetch(`u${id}`) catch (e) => "err") + "!" }
export default component App() {
  source id := 1
  <p>{loading fallback { <i>…</i> } { <b>{shout(id)}</b> }}</p>
}
```

```rx
-- reject: LATER_NOT_LIFTED
fn maybe(id: number) { id > 0 && (await fetch(`u${id}`) catch (e) => "err") }
export default component App() {
  source id := 1
  <p>{loading fallback { <i>…</i> } { <b>{maybe(id)}</b> }}</p>
}
```

An `await` written in an expression closure of reactive scope (a view
read, an equation, an effect's input, a provision, a `fn` body), however
the closure is handed on, has no flight to wait in (2026-12-13: both
checkers accepted it and both emitters threw "`await` outside an
equation's result position is not lowered yet"). A statement closure in
a handler or an action awaits as a statement, and an expression closure
there is refused by AWAIT_IN_EXPRESSION (AC-1):

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source ids := [1, 2]
  <p>{loading fallback { <i>…</i> } { <b>{ids.map(x => await load(x) catch (e) => "e")}</b> }}</p>
}
```

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
fn each(xs: number[], f) { xs.map(f) }
export default component App() {
  source ids := [1, 2]
  <p>{loading fallback { <i>…</i> } { <b>{each(ids, x => await load(x) catch (e) => "e")}</b> }}</p>
}
```

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source id := 1
  f = x => await load(x) catch (e) => "e"
  <p>{loading fallback { <i>…</i> } { <b>{f(id)}</b> }}</p>
}
```

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
fn all(xs: number[]) { xs.map(x => await load(x) catch (e) => "e") }
export default component App() {
  source ids := [1, 2]
  <p>{loading fallback { <i>…</i> } { <b>{all(ids)}</b> }}</p>
}
```

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
fn keep(xs) { xs }
export default component App() {
  source ids := [1, 2]
  u = await keep(ids.map(x => (y => await load(y) catch (e) => "e")(x))) catch (e) => "e"
  <p>{loading fallback { <i>…</i> } { <b>{u}</b> }}</p>
}
```

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
component Item(props: { cb: (x: number) => string }) {
  <b>{props.cb(1)}</b>
}
export default component App() {
  <p>{loading fallback { <i>…</i> } { <Item cb={x => await load(x) catch (e) => "e"} /> }}</p>
}
```

```rx
-- reject: AWAIT_IN_EXPRESSION
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source ids := [1, 2]
  <button onClick={() => ids.forEach(x => await load(x) catch (e) => "e")}>go</button>
}
```

The rewrite asks each item in an equation of a component of its own:

```rx
-- accept
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
component Item(props: { id: number }) {
  u = await load(props.id) catch (e) => "e"
  <li>{u}</li>
}
export default component App() {
  source ids := [1, 2]
  <ul>{loading fallback { <i>…</i> } { {for x in ids { <Item id={x} /> }} }}</ul>
}
```

A named `fn` that answers later, handed as a value, is the closure that
calls it (`ids.map(cb)` is `ids.map(x => cb(x))`), through an alias, RX's
own `map`, or a local `fn` whose body calls its parameter as a plain
function (2026-12-13: rendered `{}` per item before). Only a callee whose
declaration says what its callbacks answer takes one: an options record,
a JS function called by name, or a method that answers later itself.

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
fn cb(x: number) { load(x) }
export default component App() {
  source ids := [1, 2]
  <p>{loading fallback { <i>…</i> } { <b>{ids.map(cb)}</b> }}</p>
}
```

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source ids := [1, 2]
  get = load
  <p>{loading fallback { <i>…</i> } { <b>{map(ids, get)}</b> }}</p>
}
```

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
fn each(xs: number[], f) { xs.map(f) }
export default component App() {
  source ids := [1, 2]
  <p>{loading fallback { <i>…</i> } { <b>{each(ids, load)}</b> }}</p>
}
```

`id := id + 1` twice, then resolving `u2`: the frame is `b 2` and `u3` is
never asked.

```rx
-- reject: LOST_UPDATE
component U(props: { id: number }) {
  user = await fetch(`u${props.id}`) catch (e) => "err"
  <b>{user}</b>
}
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <U id={id} /> }} {id} {plain}
    <button onClick={() => { id := id + 1 }}>go</button>
  </p>
}
```

`id := v => v + 1; plain := plain + 1` twice, from `plain` 2: `plain` ends
at 3. The held change holds every write in it, `plain`'s too.

```rx
-- reject: LOST_UPDATE
component U(props: { id: number }) {
  user = await fetch(`u${props.id}`) catch (e) => "err"
  <b>{user}</b>
}
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <U id={id} /> }} {id} {plain}
    <button onClick={() => { id := v => v + 1; plain := plain + 1 }}>go</button>
  </p>
}
```

The pending equation in the same component:

```rx
-- reject: LOST_UPDATE
export default component App() {
  source id := 1
  user = await fetch(`u${id}`) catch (e) => "err"
  <p>
    {loading fallback { <i>…</i> } { <b>{user}</b> }} {id}
    <button onClick={() => { id := id + 1 }}>go</button>
  </p>
}
```

Through a component that passes the prop on:

```rx
-- reject: LOST_UPDATE
component U(props: { id: number }) {
  user = await fetch(`u${props.id}`) catch (e) => "err"
  <b>{user}</b>
}
component Mid(props: { id: number }) {
  <U id={props.id} />
}
export default component App() {
  source id := 1
  <p>
    {loading fallback { <i>…</i> } { <Mid id={id} /> }} {id}
    <button onClick={() => { id := id + 1 }}>go</button>
  </p>
}
```

The field the pending equation reads:

```rx
-- reject: LOST_UPDATE
export default component App() {
  source form := { a: 1, b: 0 }
  user = await fetch(`u${form.a}`) catch (e) => "err"
  <p>
    {loading fallback { <i>…</i> } { <b>{user}</b> }} {form.b}
    <button onClick={() => { form.a := form.a + 1 }}>go</button>
  </p>
}
```

The narrowing applies only where the props field is fed a static source
path: the same key read, the whole field, a computed key, the whole
`props`, or a site that feeds the field anything else (`{ a: form.b }`)
reads it whole, and a wrapper keeps the key it forwards:

```rx
-- reject: LOST_UPDATE
component U(props: { form: { a: number, b: number } }) {
  user = await fetch(`u${props.form.b}`) catch (e) => "err"
  <b>{user}</b>
}
export default component App() {
  source form := { a: 1, b: 0 }
  source k := "a"
  <p>
    {loading fallback { <i>…</i> } { <U form={form} /> }} {form.b} {k}
    <button onClick={() => { form.b := form.b + 1 }}>go</button>
  </p>
}
```

```rx
-- reject: LOST_UPDATE
component U(props: { form: { a: number, b: number } }) {
  user = await fetch(`u${props.form}`) catch (e) => "err"
  <b>{user}</b>
}
export default component App() {
  source form := { a: 1, b: 0 }
  source k := "a"
  <p>
    {loading fallback { <i>…</i> } { <U form={form} /> }} {form.b} {k}
    <button onClick={() => { form.b := form.b + 1 }}>go</button>
  </p>
}
```

```rx
-- reject: LOST_UPDATE
component U(props: { form: { a: number, b: number } }) {
  user = await fetch(`u${props.form.b}`) catch (e) => "err"
  <b>{user}</b>
}
component W(props: { form: { a: number, b: number } }) { <U form={props.form} /> }
export default component App() {
  source form := { a: 1, b: 0 }
  source k := "a"
  <p>
    {loading fallback { <i>…</i> } { <W form={form} /> }} {form.b} {k}
    <button onClick={() => { form.b := form.b + 1 }}>go</button>
  </p>
}
```

```rx
-- reject: LOST_UPDATE
component U(props: { form: { a: number, b: number } }) {
  user = await fetch(`u${props.form.a}`) catch (e) => "err"
  <b>{user}</b>
}
export default component App() {
  source form := { a: 1, b: 0 }
  source k := "a"
  <p>
    {loading fallback { <i>…</i> } { <U form={form} /><U form={{ a: form.b, b: 0 }} /> }} {form.b} {k}
    <button onClick={() => { form.b := form.b + 1 }}>go</button>
  </p>
}
```

```rx
-- reject: LOST_UPDATE
component U(props: { form: { a: number, b: number } }) {
  user = await fetch(`u${props}`) catch (e) => "err"
  <b>{user}</b>
}
export default component App() {
  source form := { a: 1, b: 0 }
  source k := "a"
  <p>
    {loading fallback { <i>…</i> } { <U form={form} /> }} {form.b} {k}
    <button onClick={() => { form.b := form.b + 1 }}>go</button>
  </p>
}
```

### Accepted variants

Functional writes compose with the held value (W-6):

```rx
-- accept
component U(props: { id: number }) {
  user = await fetch(`u${props.id}`) catch (e) => "err"
  <b>{user}</b>
}
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <U id={id} /> }} {id} {plain}
    <button onClick={() => { id := v => v + 1; plain := v => v + 1 }}>go</button>
  </p>
}
```

A run that writes no source a pending equation reads holds nothing:

```rx
-- accept
component U(props: { id: number }) {
  user = await fetch(`u${props.id}`) catch (e) => "err"
  <b>{user}</b>
}
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <U id={id} /> }} {id} {plain}
    <button onClick={() => { plain := plain + 1 }}>go</button>
  </p>
}
```

A field the pending equation does not read (disjoint keys):

```rx
-- accept
export default component App() {
  source form := { a: 1, b: 0 }
  user = await fetch(`u${form.a}`) catch (e) => "err"
  <p>
    {loading fallback { <i>…</i> } { <b>{user}</b> }} {form.b}
    <button onClick={() => { form.b := form.b + 1 }}>go</button>
  </p>
}
```

Through props too, at any depth of wrappers: a path under a props field
(`props.form.a`) fed a static path to a source (`form`, `form.x`), or
forwarded as another props field (`props.form`), reads only that path:

```rx
-- accept
component U(props: { form: { a: number, b: number } }) {
  user = await fetch(`u${props.form.a}`) catch (e) => "err"
  <b>{user}</b>
}
export default component App() {
  source form := { a: 1, b: 0 }
  <p>
    {loading fallback { <i>…</i> } { <U form={form} /> }} {form.b}
    <button onClick={() => { form.b := form.b + 1 }}>go</button>
  </p>
}
```

```rx
-- accept
component U(props: { form: { a: number, b: number } }) {
  user = await fetch(`u${props.form.a}`) catch (e) => "err"
  <b>{user}</b>
}
component W(props: { form: { a: number, b: number } }) { <U form={props.form} /> }
export default component App() {
  source form := { a: 1, b: 0 }
  source k := "a"
  <p>
    {loading fallback { <i>…</i> } { <W form={form} /> }} {form.b} {k}
    <button onClick={() => { form.b := form.b + 1 }}>go</button>
  </p>
}
```

```rx
-- accept
component U(props: { form: { a: number, b: number } }) {
  user = await fetch(`u${props.form.a}`) catch (e) => "err"
  <b>{user}</b>
}
component W(props: { form: { a: number, b: number } }) { <U form={props.form} /> }
export default component App() {
  source form := { a: 1, b: 0 }
  source k := "a"
  <p>
    {loading fallback { <i>…</i> } { <W form={form} /><U form={form} /> }} {form.b} {k}
    <button onClick={() => { form.b := form.b + 1 }}>go</button>
  </p>
}
```

### Computed keys, latest and other writes in a held run

```rx
-- reject: LOST_UPDATE
component U(props: { form: { a: number; b: number; c: number }; k: "a" | "b" | "c" }) {
  user = await fetch(`u${props.form[props.k]}`) catch (e) => "err"
  <b>{user}</b>
}
export default component App() {
  source form := { a: 1, b: 0, c: 0 }
  source k: "a" | "b" | "c" := "a"
  <p>{loading fallback { <i>…</i> } { <U form={form} k={k} /> }}<button onClick={() => { form.b := form.b + 1 }}>b</button></p>
}
```

```rx
-- accept
component U(props: { form: { a: number; b: number; c: number } }) {
  user = await fetch(`u${latest(props.form.b)}${props.form.a}`) catch (e) => "err"
  <b>{user}</b>
}
export default component App() {
  source form := { a: 1, b: 0, c: 0 }
  source n := 0
  
  <p>{loading fallback { <i>…</i> } { <U form={form} /> }}<button onClick={() => { form.b := form.b + 1 }}>b</button>{n}</p>
}
```

```rx
-- reject: LOST_UPDATE
component U(props: { form: { a: number; b: number; c: number } }) {
  user = await fetch(`u${props.form.a}`) catch (e) => "err"
  <b>{user}</b>
}
export default component App() {
  source form := { a: 1, b: 0, c: 0 }
  source n := 0
  
  <p>{loading fallback { <i>…</i> } { <U form={form} /> }}<button onClick={() => { form.a := 5; n := n + 1 }}>b</button>{n}</p>
}
```

```rx
-- accept
component U(props: { form: { a: number; b: number; c: number } }) {
  user = await fetch(`u${props.form.a}`) catch (e) => "err"
  <b>{user}</b>
}
export default component App() {
  source form := { a: 1, b: 0, c: 0 }
  source n := 0
  
  <p>{loading fallback { <i>…</i> } { <U form={form} /> }}<button onClick={() => { form.b := 5; n := n + 1 }}>b</button>{n}</p>
}
```

### Recursive forwarding

A tree passes a deeper node at each step. The checker must terminate and
still protect writes to descendants.

```rx
-- reject: LOST_UPDATE
component Tree(props: { node: any }) {
  user = await fetch(props.node.name) catch (e) => "err"
  <b>{user}{if props.node.child { <Tree node={props.node.child} /> }}</b>
}
export default component App() {
  source node := { name: "a", child: { name: "b" } }
  <p>{loading fallback { <i>…</i> } { <Tree node={node} /> }}<button onClick={() => { node.child.name := node.child.name + "!" }}>b</button></p>
}
```

```rx
-- accept
component Tree(props: { node: any }) {
  user = await fetch(props.node.name) catch (e) => "err"
  <b>{user}{if props.node.child { <Tree node={props.node.child} /> }}</b>
}
export default component App() {
  source node := { name: "a", child: { name: "b" } }
  <p>{loading fallback { <i>…</i> } { <Tree node={node} /> }}<button onClick={() => { node.child.name := old => old + "!" }}>b</button></p>
}
```

### View reads

An `await` in the view reads its sources the way an equation's does
("Variant view read"):

```rx
-- reject: LOST_UPDATE
export default component App() {
  source id := 1
  <p>
    {loading fallback { <i>…</i> } { <b>{await fetch(`u${id}`) catch (e) => "err"}</b> }} {id}
    <button onClick={() => { id := id + 1 }}>go</button>
  </p>
}
```

```rx
-- reject: LOST_UPDATE
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <b>{await fetch(`u${id}`) catch (e) => "err"}</b> }} {id} {plain}
    <button onClick={() => { id := v => v + 1; plain := plain + 1 }}>go</button>
  </p>
}
```

Through a prop, and in an attribute:

```rx
-- reject: LOST_UPDATE
component U(props: { id: number }) {
  <b>{await fetch(`u${props.id}`) catch (e) => "err"}</b>
}
export default component App() {
  source id := 1
  <p>
    {loading fallback { <i>…</i> } { <U id={id} /> }} {id}
    <button onClick={() => { id := id + 1 }}>go</button>
  </p>
}
```

```rx
-- reject: LOST_UPDATE
component U(props: { form: { a: number, b: number } }) {
  <b title={await fetch(`u${props.form.a}`) catch (e) => "err"}>u</b>
}
export default component App() {
  source form := { a: 1, b: 0 }
  <p>
    {loading fallback { <i>…</i> } { <U form={form} /> }} {form.b}
    <button onClick={() => { form.a := form.a + 1 }}>go</button>
  </p>
}
```

```rx
-- accept
export default component App() {
  source id := 1
  source plain := 0
  <p>
    {loading fallback { <i>…</i> } { <b>{await fetch(`u${id}`) catch (e) => "err"}</b> }} {id} {plain}
    <button onClick={() => { id := v => v + 1; plain := v => v + 1 }}>go</button>
  </p>
}
```

The path the view reads is kept (disjoint keys pass), through props too:

```rx
-- accept
component U(props: { form: { a: number, b: number } }) {
  <b title={await fetch(`u${props.form.a}`) catch (e) => "err"}>u</b>
}
export default component App() {
  source form := { a: 1, b: 0 }
  <p>
    {loading fallback { <i>…</i> } { <U form={form} /> }} {form.b}
    <button onClick={() => { form.b := form.b + 1 }}>go</button>
  </p>
}
```

`latest` and `peek` in the view hold nothing:

```rx
-- accept
export default component App() {
  source id := 1
  <p>
    {loading fallback { <i>…</i> } { <b>{await fetch(`u${latest(id)}`) catch (e) => "err"}</b> }} {id}
    <button onClick={() => { id := id + 1 }}>go</button>
  </p>
}
```

### Calls that answer later

A call to a `fn` whose own body awaits, in an equation or in the view, by
argument or by closure, and a `fn` imported from another module whose
signature says `pending` ("Variant fn call"):

```rx
-- reject: LOST_UPDATE
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source id := 1
  u = load(id)
  <p>{loading fallback { <i>…</i> } { <b>{u}</b> }}<button onClick={() => { id := id + 1 }}>go</button></p>
}
```

```rx
-- reject: LOST_UPDATE
export default component App() {
  source id := 1
  fn load() { await fetch(`u${id}`) catch (e) => "err" }
  u = load()
  <p>{loading fallback { <i>…</i> } { <b>{u}</b> }}<button onClick={() => { id := id + 1 }}>go</button></p>
}
```

```rx
-- reject: LOST_UPDATE
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source id := 1
  <p>{loading fallback { <i>…</i> } { <b>{load(id)}</b> }}<button onClick={() => { id := id + 1 }}>go</button></p>
}
```

```rx
-- accept
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
export default component App() {
  source id := 1
  source plain := 0
  u = load(id)
  <p>{loading fallback { <i>…</i> } { <b>{u}</b> }}<button onClick={() => { id := v => v + 1; plain := v => v + 1 }}>go</button></p>
}
```

A `fn` that only reads a pending equation does not wait, and neither does
an equation calling it: recomputing it asks nothing.

```rx
-- accept
export default component App() {
  source id := 1
  source k := 0
  user = await fetch(`u${id}`) catch (e) => "err"
  fn show(x: number) { `${user}${x}` }
  s = show(k)
  <p>{loading fallback { <i>…</i> } { <b>{s}</b> }}<button onClick={() => { k := k + 1 }}>go</button></p>
}
```

### A callback whose answer goes straight to the view

The variant above shows how a component can wait for the callback's answer.

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
component Item(props: { cb: (x: number) => string }) {
  <b>{props.cb(1)}</b>
}
export default component App() {
  <p>{loading fallback { <i>…</i> } { <Item cb={x => load(x)} /> }}</p>
}
```

```rx
-- reject: LATER_NOT_LIFTED
fn load(id: number) { await fetch(`u${id}`) catch (e) => "err" }
component Label(p: { cb: (n: number) => string }) {
  <b>{`Hello ${p.cb(1)}`}</b>
}
export default component App() {
  <Label cb={load} />
}
```

## Limits

A pending equation is one with an `await` of its own, a `held` row with
holds, or a top-level call whose result has a pending field (an
`instantiates` result, a query's `data` whose key reads the source). A
view read (`{…}`, an attribute, an `if` or `for` head) with an `await` of
its own counts the same way, and so does a call that answers later (a
`fn` whose own body awaits, followed into its body for what it reads, or
an imported one whose signature says `pending`); across modules its `pends` entry names it
`{await …} (line n)`.
Props are followed to components applied in this module and, through the
`pends` word of their signatures, to components imported from another
module, through barrels and wrappers (S-infer-14). An equation pending
only because it reads another pending equation is not counted itself:
recomputing it does not wait. A call whose result has a pending field
cannot sit anywhere else in an equation or a view read: it is refused
where it is not bound directly (E-9 INSTANTIATION_NOT_BOUND, MO-10f
RESULT_AS_VALUE), so a nested one needs no tracing. A field passed into
a JS host is not traced.

Across modules the `pends` entry carries the same static path (S-infer-14).
A two-part entry from an older library still covers the whole prop.
