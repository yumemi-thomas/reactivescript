# S-fail-6 — a fallback lives only while it shows

Rules: H-12, D-41, RG-1a, EF-2, O-2. An `errored` fallback is a region made
when the boundary catches and ended when an answer replaces the error, as
Solid's boundary makes its fallback each time it catches. While the content
is healthy no fallback exists: its effects do not run, and a fallback shown
again starts fresh. Found by the reference interpreter, which made the
fallback with the boundary and ran its effects while the content showed
(the oracle and the compiled program did not), while checking whether a
fallback could retry on its key (S-fail-5).

## Program

```rx
error Big(n) => `big ${n}`
component F(props: { id: number }) {
  source seen := 0
  effect (props.id) { log("fallback " + $0); return () => { log("close " + $0) } }
  <p>failed {seen}</p>
}
export default component App() {
  source id := 1
  v = id > 5 ? throw Big(id) : id
  <div>{errored fallback(e) { <F id={id} /> } { <p>ok {v}</p> }}</div>
}
```

## Frames

| instant | action | frame | effect |
| --- | --- | --- | --- |
| 0 | mount | `ok 1` | |
| 1 | handler `id := 2` | `ok 2` | |
| 2 | handler `id := 9` | `failed 0` | `log(fallback 9)` |
| 3 | handler `seen := 4` | `failed 4` | |
| 4 | handler `id := 8` | `failed 4` | `log(close 9); log(fallback 8)` |
| 5 | handler `id := 3` | `ok 3` | `log(close 8)` |
| 6 | handler `id := 7` | `failed 0` | `log(fallback 7)` |

Instants 0–1: no fallback exists, so its effect does not run. Instant 4:
the failure changes while the fallback shows; it is the same fallback (its
`seen` stays) and its effect follows `id`. Instant 5: the answer ends the
fallback and its effect cleans up. Instant 6: the next failure makes a
fresh fallback.
