# S-core-eager — an unread equation over a held source and a plain write

Rules exercised: E-3, H-3.

## Program

```rx
export default component App() {
  source open := true
  source page := 1
  both = { open: open, page: page }
  action go() {
    page := 2
    let r = await fetch("save") catch (e) => ""
  }
  <p>{open ? "yes" : "no"}:{page}</p>
}
```

## Frames

| instant | action                    | frame   |
| ------- | ------------------------- | ------- |
| 0       | mount                     | `yes:1` |
| 1       | handler `go()`            | `yes:1` |
| 2       | handler `open := false`   | `yes:1`  |
| 3       | resolve "save" "ok"       | `no:2`  |
