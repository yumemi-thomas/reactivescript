# S-alias-2 — a source written another source's record holds its fields, not the record

Rules exercised: W-1a, ST-2a. `saved := form` writes form's value into saved: saved's root is its own, and its fields are
form's (the same objects, ST-2). A path write of form's root (\`form.x := …\`) leaves saved as it was. Solid's store
writes a root write into the store's own root; the interpreter held form's record itself under both names until
re-check 15's round (it agreed only while the two were equal by paths, E-6), and now copies the root as the store does.

## Program

```rx
type F = { x: number }
export default component App() {
  source form: F := { x: 0 }
  source saved: F := { x: 5 }
  <p>{form.x} ; {saved.x}</p>
}
```

## Frames

| instant | action | frame | effect |
| ------- | ------ | ----- | ------ |
| 0 | mount | `0 ; 5` | — |
| 1 | handler `saved := form` | `0 ; 0` | — |
| 2 | handler `form.x := 1` | `1 ; 0` | — |
| 3 | handler `saved := { x: 9 }` | `1 ; 9` | — |
| 4 | handler `form.x := 2` | `2 ; 9` | — |
