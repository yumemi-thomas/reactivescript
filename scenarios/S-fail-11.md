# S-fail-11 — a typed boundary whose content a catch-all inside it takes whole shows nothing

Rules exercised: R-f-4a, R-f-4. Credit: solidjs/reactivescript#98 (4fa970ad, narrowed in caa132d4) found it; the
narrow form is taken.

`errored fallback(e: NotFound) { … } { errored fallback { … } { … } }`: the inner boundary takes every failure of the
content first, and a fallback that cannot fail sends nothing on, so the typed fallback can never show. Where the inner
fallback can itself fail — it reads a value, or renders a component — a failure there reaches the outer boundary, and
the program is accepted (the variant below shows the outer fallback).

## Program

```rx
error NotFound
error Offline
export default component App() {
  failed = throw Offline()
  fallbackFailed = throw NotFound()
  errored fallback(e: NotFound) { <p>missing</p> } {
    errored fallback(e) { <p>{fallbackFailed}</p> } { <p>{failed}</p> }
  }
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `missing` |

## Rejected variants

```rx
-- reject: DEAD_TYPED_BOUNDARY
error NotFound
export default component App() {
  errored fallback(e: NotFound) { <p>missing</p> } {
    errored fallback { <p>failed</p> } { <p>x</p> }
  }
}
```

Plain elements with literal attributes around the catch-all do not change it:

```rx
-- reject: DEAD_TYPED_BOUNDARY
error NotFound
export default component App() {
  source n := 1
  errored fallback(e: NotFound) { <p>missing</p> } {
    <section class="pane">
      <h2>title</h2>
      {errored fallback { <p>failed: <b>{"!"}</b></p> } { <p>{n}</p> }}
    </section>
  }
}
```

## Accepted variants

The typed boundary inside the catch-all is the fix:

```rx
-- accept
error NotFound
export default component App() {
  errored fallback { <p>failed</p> } {
    errored fallback(e: NotFound) { <p>missing</p> } { <p>x</p> }
  }
}
```

Content beside the catch-all can still fail into the typed boundary:

```rx
-- accept
error NotFound
export default component App() {
  source n := 1
  errored fallback(e: NotFound) { <p>missing</p> } {
    <p>{n}</p>
    errored fallback { <p>failed</p> } { <p>x</p> }
  }
}
```
