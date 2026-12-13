# S-surface-17 — JSX text keeps the spaces of its line

Rules exercised: 07 §4. Credit: solidjs/reactivescript#98 (6ac4e3bc) found that `<span> · note</span>` lost its
space: the parsers dropped the white space at an element's edge, which JSX keeps.

Text is read as Solid's compiler reads it: the white space of a line stays (one space for a run of it), at an
element's edge too; what holds a line break is the formatting: each line's indentation goes, a line of white space
alone goes, and lines of text are joined by one space. The frame below is compared as written (a frame's white space
is collapsed and trimmed, so the spaces that matter are the ones between text and an element). The line breaks
between a table's cells are no text, which HTML would refuse inside a `<tr>`; a space between two cells on one line
is text, as in Solid's JSX, whose compiler refuses it.

## Program

```rx
export default component App(props: { id?: string }) {
  <p><b>x</b><span> · note</span></p>
  <p><b>foo</b> bar <i>!</i></p>
  <p><b>baz</b> <b>qux</b></p>
  <p>
    <b id={props.id}>a</b>
    <b id={props.id}>b</b>
    two

      lines   and   runs
  </p>
  <p>c<i> </i>d</p>
  <table><tbody>
    <tr>
      <td>{props.id ?? "e"}</td>
      <td>{props.id ?? "f"}</td>
    </tr>
  </tbody></table>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `x · notefoo bar !baz quxabtwo lines and runsc def` |
