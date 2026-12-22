# S-fail-7 — One failure takes another's place

Rules exercised: R-f-4, H-12.

## Modules

```rx
-- module: ./api.d.rx
export pure fn ask(id: number): Promise<number>
```

## Program

```rx
import { ask } from "./api"
export error Over(n: number) => `${n} is over`
export default component App() {
  source id := 1
  v = await ask(id)
  shown = v > 5 ? throw Over(v) : v
  errored fallback(e) { <p>{e.message}</p> } {
    loading fallback { <p>…</p> } { <p>{shown}</p> }
  }
}
```

`e` is what the boundary has caught now, not what it caught first: a
fallback that stays while the failure under it changes says the new one.
An answer that is no failure puts the content back.

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `…` |
| 1 | resolve "ask:1" 7 | `7 is over` |
| 2 | handler `id := 2` | `7 is over` |
| 3 | resolve "ask:2" 8 | `8 is over` |
| 4 | handler `id := 3` | `8 is over` |
| 5 | resolve "ask:3" 2 | `2` |
