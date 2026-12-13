# S-surface-20 — numbers, regular expressions and operators are JavaScript's

Rules exercised: 07 §3, 07 §3b. Found by `ref/test262` (ba184b6f): both parsers read a number with
`^\d[\d_]*(\.\d+)?`, so `2.e1` was `2 .e1` (a member read: undefined) and `005` was 5; `--x` was `-(-x)`; `a ?? b || c`
was read where JavaScript refuses it; `() => {}` was `() => ({})`; and `1e3`, `.5`, `0x1F`, `1n`, `/a/`, unary `+`,
`~`, `typeof`, `void`, `**`, the bitwise and shift operators, `in` and the comma were refused.

A number is read as an ES module reads it: decimal with an exponent and separators, a leading or trailing `.`,
`0x`/`0o`/`0b`, a BigInt (`n`); a regular expression literal is read and checked as JavaScript checks it, and is a new
object each time it is evaluated. The operators are JavaScript's, with its precedence (`**` right to left). `() => {}`
is the closure that does nothing, in either scope.

## Program

```rx
export default component App() {
  n = [1e3, .5, 5., 2.e1, 1_000, 0x1F, 0o17, 0b101, 1e400 > 1e308]
  o = [+"3", -(-2), ~5, typeof 1, void 0, 2 ** 3 ** 2, (-2) ** 2, 7 & 3, 6 | 1, 5 ^ 1, 1 << 4, -16 >> 2, -16 >>> 28]
  big = 0xFFn * 2n + 1n
  re = /a+b/g
  hit = re.test("caab")
  noop = () => {}
  seq = (noop(), 2)
  mixed = (0 || null) ?? "d"
  has = "length" in [1]
  <p>{n.join(",")}</p>
  <p>{o.join(",")}</p>
  <p>{big.toString()}:{typeof big}:{re.source}:{re.flags}:{hit ? "y" : "n"}</p>
  <p>{seq}:{typeof noop}:{noop() == undefined ? "y" : "n"}:{mixed}:{has ? "y" : "n"}</p>
}
```

## Frames

| instant | action | frame |
| ------- | ------ | ----- |
| 0 | mount | `1000,0.5,5,20,1000,31,15,5,true3,2,-6,number,,512,4,3,7,4,16,-4,15511:bigint:a+b:g:y2:function:y:d:y` |

## Rejected variants

What JavaScript refuses in a module is refused, where it is written. A legacy octal:

```rx
-- reject: PARSE
export default component App() {
  <p>{005}</p>
}
```

A separator that is not between two digits:

```rx
-- reject: PARSE
export default component App() {
  <p>{1__0}</p>
}
```

A name right after a number (`10.` then `_1`, which JavaScript does not read as a member):

```rx
-- reject: PARSE
export default component App() {
  <p>{10._1}</p>
}
```

An exponent with no digits:

```rx
-- reject: PARSE
export default component App() {
  <p>{1e}</p>
}
```

A regular expression JavaScript refuses:

```rx
-- reject: PARSE
export default component App() {
  <p>{/(/.source}</p>
}
```

`--` and `++` are JavaScript's update operators, which .rx removes: never a double sign.

```rx
-- reject: ASSIGNMENT
export default component App() {
  source x := 1
  <p>{--x}</p>
}
```

```rx
-- reject: ASSIGNMENT
export default component App() {
  source x := 1
  <p>{x--1}</p>
}
```

`??` beside `||` or `&&` needs parentheses, as in JavaScript:

```rx
-- reject: PARSE
export default component App() {
  source a := 0
  <p>{a ?? 1 || 2}</p>
}
```

A unary operator before the left side of `**` needs parentheses:

```rx
-- reject: PARSE
export default component App() {
  <p>{-2 ** 2}</p>
}
```

Braces that hold only names after `=>` are a block in JavaScript, which answers nothing: a record is written in
parentheses.

```rx
-- reject: PARSE
export default component App() {
  source a := 1
  f = (x) => { a }
  <p>{f(1).a}</p>
}
```

Two parameters of one arrow with one name:

```rx
-- reject: PARSE
export default component App() {
  f = (a, a) => a
  <p>{f(1, 2)}</p>
}
```
