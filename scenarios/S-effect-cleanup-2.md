# S-effect-cleanup-2 — keep a registration while a read fails

Rules EF-2a, EF-5. A failed effect input skips the body. Its last cleanup belongs to the next successful application or disposal.

## Program

```rx
export default component App() {
  source broken := false
  key = broken ? fail("down") : "ready"
  effect (key) { log("add " + $0); return () => { log("drop " + $0) } }
  errored fallback(e) { <i>offline</i> } { <b>{key}</b> }
}
```

## Frames

| instant | action | frame | effect |
| --- | --- | --- | --- |
| 0 | mount | `ready` | `log(add ready)` |
| 1 | handler `broken := true` | `offline` | |
| 2 | handler `broken := false` | `ready` | `log(drop ready); log(add ready)` |
