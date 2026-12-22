# S-reentry — a source wrapped in itself

## Program

```rx
export default component App() {
  source count := 0
  source v0: any := [0]
  action bump() { count := count + 1 }
  action wrap() { v0 := [v0] }
  action put() { v0 := [bump] }
  effect (count, v0) { if ($0 < 4 && $1[0][0]) { $1[0][0]() } }

  <p>{count}</p>
}
```

## Frames

| instant | action            | frame | effect |
| ------- | ----------------- | ----- | ------ |
| 0       | mount             | `0`   | —      |
| 1       | handler `put()`   | `0`   | —      |
| 2       | handler `wrap()`  | `0`   | —      |
