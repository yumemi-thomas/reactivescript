# S-for-index — a row's index

Rules exercised: RG-2a, RG-2b, RG-2c, 07 §4.

## Program

```rx
export default component App() {
  source xs := ["a", "b", "c"]
  <p>{for (x, i) in xs { <i>{str(i)}{x} </i> }}</p>
  <button onClick={() => { xs := v => [v[2], v[0], v[1]] }}>rotate</button>
}
```

`for (x, i) in xs` names the row's index beside the row (RG-2b: the index
is an equation the row reads, where the row's element is a constant). It
lowers to Solid's `<For>` and its index accessor. The rows are still
identified by their element (RG-2a): rotating the list moves each row's
region, while the index each row shows is where it stands now.

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `0a 1b 2c rotate` |
| 1 | handler `xs := ["c", "a", "b"]` | `0c 1a 2b rotate` |

## Rejected variants

```rx
-- reject: WRITE_TO_NON_SOURCE
export default component App() {
  source xs := ["a", "b"]
  <p>{for (x, i) in xs { <button onClick={() => { i := 0 }}>{x}</button> }}</p>
}
```

The index is an equation: nothing writes it.
