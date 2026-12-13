# S-surface-15 — a string's escapes are JavaScript's

Rules exercised: 07 §3a. Credit: solidjs/reactivescript#98 found the bug (5fc18a64): both parsers dropped the
backslash and kept the letter, so `"a\nb"` was the text `anb`.

A quoted string and a template cook their escapes as an ES module does: `\n \t \r \b \f \v \0`, a quote or a
backslash, `\xHH`, `\uHHHH` (a surrogate pair is one character), `\u{…}`, a line continuation (a backslash before a
line end is nothing), and any other character after a backslash is that character. A template's own line end is
`\n`, however the file ends its lines. An attribute's quoted value is JSX's, not a string expression: its text as
written, backslashes kept (`<input pattern="\d+">`), as Solid's JSX has it; `{"…"}` cooks.

## Program

```rx
component Raw(props: { v: string }) {
  <i>{props.v}</i>
}
export default component App() {
  a = "a\nb\t\"\\"
  b = '\b\f\r\v\0\'\x41\u0042\u{1F30D}\uD83C\uDF0D\q'
  c = `c\td\n\`\${x}\\${1 + 1}\r`
  d = "join\
ed"
  e = `join\
ed`
  f = "\u{00000041}\x7e"
  <p>{a.length}:{a.charCodeAt(1)}:{a.charCodeAt(3)}:{a.charCodeAt(4)}:{a.charCodeAt(5)}</p>
  <p>{b.charCodeAt(0)}:{b.charCodeAt(1)}:{b.charCodeAt(2)}:{b.charCodeAt(3)}:{b.charCodeAt(4)}:{b.charCodeAt(5)}:{b.slice(6)}</p>
  <p>{c.charCodeAt(1)}:{c.charCodeAt(3)}:{c.charCodeAt(4)}:{c.slice(5, -1)}:{c.charCodeAt(c.length - 1)}</p>
  <p>{d}:{e}:{f}</p>
  <Raw v="\d+\n"/><Raw v={"\d+\x21"}/>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `6:10:9:34:928:12:13:11:0:39:AB🌍🌍q9:10:96:${x}\2:13joined:joined:A~\d+\nd+!` |

## Rejected variants

What JavaScript refuses in a module is refused, at the backslash.

```rx
-- reject: PARSE
export default component App() {
  <p>{"\x4"}</p>
}
```

```rx
-- reject: PARSE
export default component App() {
  <p>{`\u{110000}`}</p>
}
```

```rx
-- reject: PARSE
export default component App() {
  <p>{"\u12"}</p>
}
```

A lone surrogate is no character: no string of the compiler (Rust's) holds one, and a page shows it as `�`.

```rx
-- reject: PARSE
export default component App() {
  <p>{"\uD800"}</p>
}
```

```rx
-- reject: PARSE
export default component App() {
  <p>{"\u{DC00}"}</p>
}
```

A legacy octal escape, and `\8`, are errors in strict mode.

```rx
-- reject: PARSE
export default component App() {
  <p>{"\01"}</p>
}
```

```rx
-- reject: PARSE
export default component App() {
  <p>{`\8`}</p>
}
```

A quoted string ends on its line, as in JavaScript; a template may span lines.

```rx
-- reject: PARSE
export default component App() {
  a = "one
two"
  <p>{a}</p>
}
```

## Accepted variants

```rx
-- accept
export default component App() {
  a = `one
two`
  <p>{a.length}</p>
}
```
