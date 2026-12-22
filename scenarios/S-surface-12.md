# S-surface-12 — A `<style>` element: written with attributes

Rules exercised: 07 §6b CSS-1, CSS-1a.

## Program

```rx
export default component App() {
  source css := "i{}"
  <style>
    p { margin: 0 }
  </style>
  <div>
    <style media="all">{css}</style>
    <p>x</p>
    <button onClick={() => { css := "b{}" }}>swap</button>
  </div>
}
```

The first `<style>` is the view's stylesheet (CSS-1): raw text, scoped, not
in the frame. The second has an attribute, so it is the HTML element
(CSS-1a): it stands where it is written, inside an element, and its text is
an expression the handler changes, as any element's is. A head manager
renders a route's styles this way (TanStack Router's `Asset`, ports/).

## Frames

| instant | action                 | frame      |
| ------- | ---------------------- | ---------- |
| 0       | mount                  | `i{}xswap` |
| 1       | handler `css := "b{}"` | `b{}xswap` |

## Scoped CSS

```
    p.h1 { margin: 0 }
```

(`h1`: the scope class, `tsrx-` and eight hex digits.)

## Rejected variants

```rx
-- reject: PARSE
export default component App() {
  styles = <style ref={x}>p { margin: 0 }</style>
  <p>x</p>
}
```

`ref` on a `<style>` is TSRX's class map, which `.rx` writes as a
declaration (CSS-5).
