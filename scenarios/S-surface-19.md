# S-surface-19 — a stylesheet that names only another component's elements styles nothing

Rules exercised: 07 CSS-2a, CSS-2. Credit: solidjs/reactivescript#98 (a5e90309, and 8b241fa0 for the notes example)
found that a rule of one component's `<style>` meant for another component of the file styled nothing, silently —
our own `examples/notes/ui.rx` had two (`td`, `.when` in NoteList's style; the elements are Row's).

A component is its own view (CSS-2): a class or an element type that a component's stylesheet names, that its own
markup does not have and another component of the module does, is `STYLE_SCOPE`. The program below has each case that
stays legal: a rule of the component's own, a `:global(…)` part, a rule for children the caller passes (they are the
caller's elements), and a class whose element is computed (`class={kind}`: what it holds is not known, so nothing of
that stylesheet's classes is judged).

## Program

```rx
component Row(props: { kind: string }) {
  <style>
    li { list-style: none }
    .row { color: gray }
  </style>
  <li class="row">{props.kind}</li>
}
component Tag(props: { kind: string }) {
  <style>
    .on { font-weight: bold }
  </style>
  <b class={props.kind}>t</b>
}
component Box(props: { children: View }) {
  <style>
    section :global(.row) { margin: 0 }
    section { padding: 0 }
  </style>
  <section>{props.children}</section>
}
export default component App() {
  <style>
    i { color: red }
  </style>
  <Box><i>x</i></Box>
  <ul><Row kind="a" /></ul>
  <Tag kind="on" />
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `xat` |

## Rejected variants

```rx
-- reject: STYLE_SCOPE
component Row() {
  <li class="row">x</li>
}
export default component App() {
  <style>
    .row { color: red }
  </style>
  <ul><Row /></ul>
}
```

An element type is a selector as a class is (the notes example's `td`):

```rx
-- reject: STYLE_SCOPE
component Row() {
  <tr><td>x</td></tr>
}
export default component App() {
  <style>
    table { width: 100% }
    @media (min-width: 600px) { td { padding: 4px } }
  </style>
  <table><tbody><Row /></tbody></table>
}
```
