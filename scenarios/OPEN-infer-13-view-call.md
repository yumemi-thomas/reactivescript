# OPEN-infer-13-view-call — a call that answers later, read in the view

**Closed 2026-12-13.** Both lowerings lift the call (07 §3), the oracle
reads it through its own memo, and the interpreter asks its arguments and
body on σ′. The frames below now run as S-infer-13 "Variant fn call in the
view" (with stale/current rejection, `errored`, nested, attribute, guarded
`if` head, non-result equation and sync-control variants) and S-infer-14
"Variant imported fn call in the view". This file is kept only as the
record of the bug; the runners skip it.

Parked from S-infer-13 (2026-12-13). The runners skip `OPEN-*` files; the
crate diff still parses and checks the program.

Rules: AC-1h, H-3, 07 §3, spec/06 G6 ("So does a call that answers later").

## Program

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

The checker accepts it (no write here) and treats `{load(id)}` as a
pending view read for LOST_UPDATE (S-infer-13 "Calls that answer later").
The intended frames are those of S-infer-13 "Variant fn call" (`u = load(id)`):

| instant | action                        | frame         |
| ------- | ----------------------------- | ------------- |
| 0       | mount                         | `… 1 0`       |
| 1       | resolve "u1" "a"              | `a 1 0`       |
| 2       | handler `id := v => v + 1`    | `a 1 0`       |
| 3       | handler `id := v => v + 1`    | `a 1 0`       |
| 4       | resolve "u2" "b"              | `a 1 0`       |
| 5       | resolve "u3" "c"              | `c 3 0`       |

## Evidence (2026-12-13, solid-js 2.0.5 next @ c6b6898)

- compiled, both lowerings (`npm run compiled`, `RX_CRATE=1 npm run
  compiled`): `{} 1 0` from the mount on. The view emits
  `__rt.show(v$load(v$id()))`: the call returns the async body's Promise and
  nothing hoists it into a memo, as 07 §3 does for an `await` written in the
  view and as `u = load(id)` gets as an equation. The oracle shows `{} 1 0`
  as well.
- interpreter: `a 1 0` up to instant 3, then `a 3 0` at instant 4. The
  argument `id` is read by the view's reader, outside any `await` operand,
  so a held display's maintenance re-run is served the committed `id` (D-3)
  and the stale `u2` releases the change. That is the bug fixed for
  `{await …}` in S-infer-13. It is left as is here because there is no Solid
  ground truth until the compiler hoists the call.

To close it: hoist a call to a `fn` whose own body awaits, read in a view
(a `{…}`, an attribute, an `if` or `for` head), into its own memo in both
lowerings. Then make the interpreter evaluate that call as the equation the
view makes (arguments and body on σ′, never served) and move these frames
into S-infer-13.
