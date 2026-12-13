# S-surface-21 — a value that is nothing shows nothing, as in JSX

Rules exercised: 11 CP-1 (`show`), 03 RG-4c. Found porting SolidStart's HackerNews to `.rx` (2026-11-29): an Ask story
has no `domain`, the original's `({story.domain})` shows `()`, and the port showed `(undefined)` — `{e}` formatted every
value, where Solid's JSX shows nothing for `undefined`, `null` and a boolean. A Solid developer reads `{e}` as JSX.

`{e}` shows a string or a number as its text; `undefined`, `null`, `true` and `false` show nothing. `str(e)` is the
value's text whatever it is (`"undefined"`, `"false"`), and a template formats each part as JavaScript does.

## Program

```rx
export default component App() {
  source story := { title: "Ask HN", domain: undefined, points: 0 }
  source items := 0
  <p>{story.title} ({story.domain}) {null} {items > 0 && "items"} {items == 0}</p>
  <p>{str(story.domain)} {`${items > 0}`}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `Ask HN () undefined false` |
| 1 | handler `story := { title: "Show HN", domain: "example.com", points: 1 }` | `Show HN (example.com) example.com false` |
| 2 | handler `items := 2` | `Show HN (example.com) items example.com true` |
