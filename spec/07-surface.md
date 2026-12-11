# 07 — Surface

**Status: OPEN (2026-10-22).** Concrete syntax for everything 02–06 gives a
semantics to. Written last, so every form below names the rule it spells.
`ref/src/parse.ts` implements this grammar and every scenario parses under
it; `S-surface-1` exercises the parts the semantic scenarios do not (types,
imports, handlers, template literals, method calls, functional writes). Ruled so far: file = module; `source` / `=` / `:=`; imports
`io` unless `pure`; handlers are JSX attributes; `c ? a : b` only; streams
are `await*`; `errored fallback(e)`; `.rx`; the `fails` row (§9). The list
at the end records each.

Design stance: the expression language is TypeScript's, verbatim, minus the
forms the scopes forbid; the reactive forms are few and spelled with words
(`source`, `effect`, `action`, `pre`, `peek`, `latest`, `pending?`) rather
than sigils, because an AI reader keys on words. JSX elements are kept
verbatim; control flow inside markup is braced forms, not components.

---

## 1. Files and modules

A file (`.rx`) is a module. Its top level is imports, exports and
declarations. A declaration at the top level lives for the module's lifetime
(a module-level `source` is app state, as a module-level signal is in Solid).

```rx
import { fetchUser } from "./api"          // an io value: callable only in imperative scope (IO-2)
import pure { formatName } from "./format" // a lifted value function: callable anywhere (E-9)
import { Avatar } from "./Avatar.rx"       // a component; its rows come from Avatar.rx's signature (09 MO-3)
import * as Select from "./select.rx"      // a namespace: <Select.Root>, <Select.Item>, the type Select.Opt (09 MO-6d)

export component Profile(props: { id: number }) { … }
```

- Every JS import is `io` unless imported `pure` (R-io-4). `pure` is the
  one word in the language that lowers taint, and it is unchecked for JS;
  inside `.rx` the row is inferred and only rises: a `fn` that calls `io`
  is a compile error, an `io` call outside imperative scope is a compile
  error (R-io-1..3). `fn` is pure by definition, `action` is `io`. `pure`
  means *safe to call from reactive scope* — no writes to reactive state,
  safe to re-ask — so a data loader (`fetchUser`) is imported `pure`: it
  returns a promise the equation awaits (R-1), and re-asking it is what a
  new question does.
- `import pure { getUser, NotFound } from "./api" fails NotFound` declares
  what the import's promises reject with (R-f-8); without `fails`, `Error`.
  A declaration file `api.d.rx` beside the JS module says it once instead,
  and the import then states nothing (09 MO-8).
- **A module is declarations; a view is a component's** (ruled
  2026-10-25). The app's entry is the entry module's default component,
  `export default component App() { … }`, which the runtime mounts (MO-1c).
  Markup at a module's top level is `TOP_LEVEL_MARKUP`. So where a `source`
  is written says what it is: inside a component it is the instance's
  state; at a module's top level it is app state — instantiated once per
  app, and on the server once per request (MO-1b, SV-4), never a JS module
  variable shared across requests. Module state lives as long as the app
  and there is one of it: state for a subtree, a route or an instance
  belongs in a component, shared down through a context (RG-7).
- **§1b A name imported from JavaScript and written nowhere** (2026-11-27) is not imported when the module runs, as
  one written only in types is not (TypeScript leaves both out): it may be a type of the module's `.d.ts`, which the
  JS module does not export (`import { fetchIssues, Issue } from "./api.js"` with `Issue` unused failed the bundle,
  `MISSING_EXPORT`). In reactive scope there is no `as` but after a list, a record or a literal written out (§5): an
  expression carries no type of its own (§2); a parse failure at `as` there, and a name `as` that is not declared, say
  so. In imperative code `e as T` is written (§5).
- **§1c A default and named exports in one import** (2026-12-05, re-check 10's R10-3): `import dayjs, { Dayjs } from
  "dayjs"` is read as `import { default as dayjs, Dayjs } from "dayjs"`, which it is — the standard spelling of both
  libraries' TypeScript examples, and a bare PARSE in 2 of re-check 10's 8 fresh apps. `import d, * as ns from "m"` is
  refused printing the two lines it is (`import d from "m"`, `import * as Ns from "m"`). The tree-sitter grammar had it
  from TSX; `test/corpus` holds both forms now.
- **§1d What JavaScript and TypeScript write that .rx does not** (2026-12-05, re-check 10's A). Each form the packages'
  own examples use (every code block of the documentation of the packages the benchmark installs and the reviews' apps
  import, `ref/syntax/snippets.json`: 768 blocks of 147 packages) and each module, expression and statement form of
  ECMAScript and TypeScript (`ref/syntax/forms.json`) is either read by both parsers or refused with a message that
  prints the .rx spelling (`ref/syntax/run.mjs`, a ratchet of the bare ones toward none: 94 instances of 57 forms at
  9330f456, none now). What is refused, and what is written instead, is said by both parsers alike (`jsForm`,
  `js_form`): `import type` (a type is imported by its name and is not imported at run time, §1b), `export const x`
  (`export x = …`), `export default` of a value, `export *`, `class` (a `.js` module's), `enum` (a union of literals),
  `interface` (`type T = { … }`), `while`, `do`, `break` and labels, `for await`, a `function` anywhere, a record's
  getters and methods (closures in fields), the comma operator, `f?.()`, `x!`, a closure's parameter that is a pattern
  or a rest, `??=` and its kin, a list's holes, an import's attributes, and a statement, a value or markup with `;` at
  a module's top level.
- **§1a An import for its effect** (proposed 2026-11-19).
  `import "./styles.css"` or `import "@fontsource/inter"` imports a module
  for what loading it does: a stylesheet a UI kit ships, a polyfill, a
  font. It binds nothing, needs no declaration file, and the compiled
  module imports it as written (a bundler loads the stylesheet). An `.rx`
  module is imported for what it exports, never this way (`PARSE`).
  S-module-24; `examples/wardic`.
- `export` works on `component`, `fn`, `action`, `error`, `type`, and
  module-level sources and equations (exported as accessors — a module
  boundary is a value boundary, never a write boundary: W-1 holds across
  modules). What an import binds and what is checked across the boundary
  is 09-modules.

## 2. Declarations (02 §1)

```rx
source count: number := 0              // E-4: assigned once, written only in imperative scope
source user = await fetchUser(id)      // ST-5: a source with a standing question
double = count * 2                     // E-1: an equation; holds for all time
label: string = `${user.name} (${count})`
deferred preview = await render(doc)   // H-1: declared lag
rows key id = map(items, …)            // ST-4: keyed collection
selected = draft(pre selected -> {}) { d[id] := true }   // ST-3
effect (count, user.name) { log($0, $1) }   // EF: compute half in parens, apply half in braces; `$0…$n` are the values
effect () { … }                        // EF-4: the mount hook
source messages = await* stream(room) -> []   // ST-6b + R-7: a stream with a first paint
rows key id = fetchedRows              // ST-4: a keyed collection; `source rows key id = …` is also allowed
fn area(ref w: number, h: number): number => w * h       // E-9: `ref` is an instantiation parameter
fn Counter(ref start: number) {        // RG-6: an instantiating fn — has declarations
  source n := peek(start)              // E-4: a ref parameter is reactive — the snapshot is written as one
  n
}
action save(name: string) { … }        // AC-1
component Row(props: { item: Item }) { … }   // RG-4
component Header() { … }               // no props
context theme: Theme = defaultTheme    // RG-7a: a declared context (module level); `= …` is its default
provide theme = settings.theme         // RG-7b: to everything rendered beneath
palette = (use theme).palette          // RG-7b: the nearest provision above
provide fields = { add: addField }    // O-4: a context is read beneath it; to let readers write, provide actions
error NotFound(id: number) => `no user ${id}`   // R-f-1: an error class; `NotFound(3)` constructs one
```

- Types are TypeScript's, after the name. On a source they type the value;
  on an equation, the value it holds; on `fn`/`action`/`component`
  parameters as in TS. A fn's result type may be a record or a function
  type (2026-11-24): `{`, and `(…) =>` with no parameters or named and
  typed ones, are the type's where a type begins (first, or after `|`,
  `&`, `=>`); the next `{` or `=>` is the body's (S-types-2).
- A `fn` may have type parameters, `fn first<T>(xs: T[]): T | undefined`
  (proposed 2026-11-25): TypeScript's text, after the name. The checkers
  read none of it and the JavaScript has none. A call infers them; a call
  has no type arguments of its own for them (`a<b>(c)` is §3's). An
  action and a server fn have none. S-generic-1.
- A component and a type alias may have them as well (proposed
  2026-11-26, proposals/28): `component List<T>(props: { items: T[];
  children: (r: { item: T }) => View })`, `type Item<T> = { v: T }`. A
  tag infers them from what the component is given; no type argument
  is written at a tag. The checkers read one thing of them: a generic
  alias applied, `Slot<View>`, is read with each parameter's name
  replaced by its argument (a default where none is written), so a
  prop that is a view there is one (RG-4c); and a type parameter stands
  for a value's type, never for a view — a view is not given on to a
  prop declared `T`, and children are not declared one
  (`VIEW_NOT_SHOWN`). Inside a generic declaration a parameter's name
  is no type of the module. An alias that binds a parameter's name
  again (`infer T`, a mapped type's key, a generic function type) is
  not read, as a type of JavaScript is not. S-generic-2.
- `source x = e` (not `:=`) is the only place `=` declares something that
  can be written.
- `pre x -> init` is `pre x` with the value for the first instant (C-2a).
- A declaration is terminated by a newline or `;`.

## 3. Expressions (02 §1, 04)

TypeScript expression grammar verbatim, with these removals and additions.

Removed (unwritable, bin U): assignment and update operators (`=`, `+=`,
`++`, …), `delete`, `new` on reactive values, `this`, `function`
expressions, `async`/generators, `?.` on a probe. `--x` and `++x` are
refused by name (`PARSE`, naming `x := x - 1` in a handler), never read as
a double sign; `-(-x)` and `- -x` are. Arrow functions are
allowed and are reactive (lifted) in reactive scope, imperative in
imperative scope (SC-3). Braces after `=>` are a block, as in JavaScript:
`() => {}` is the closure that does nothing and answers `undefined`, in
either scope (it holds no statement); braces that hold only names
(`x => { a }`, `x => { a, b }`) are refused, naming `=> ({ a })` — a block
that answers nothing to JavaScript, a record to the reader (2026-11-29: both
parsers read them as a record, `() => {}` as `() => ({})`). An arrow's
parameters have distinct names. The operators are JavaScript's, with its
precedence: unary `!`, `-`, `+`, `~`, `typeof`, `void`; `**` (right to
left; a unary operator before its left side needs parentheses, `(-a) ** b`,
as JavaScript refuses `-a ** b`); `*`, `/`, `%`, `+`, `-`; the shifts
`<<`, `>>`, `>>>`; `<`, `<=`, `>`, `>=`, `in`, `instanceof`; `==`, `!=`
(E-6); `&`, `^`, `|`; `&&`, `||`; `??`, which does not mix with `||` or
`&&` without parentheses (`(a || b) ?? c`), as in JavaScript; `?:`; and
the comma, `(a, b)`, where a comma separates nothing else — in
parentheses and an equation's whole right side (2026-11-29: the parsers
read `!`, `-`, the arithmetic and comparison operators, `&&`, `||` and `??`,
and nothing else). A field read `o.p`, an index `o[k]` and a method
call `o.m()` are JavaScript's: of `null` or `undefined` they fail (a
`TypeError`, a failure the nearest `errored` shows, 04 R-f), and `o?.p`
answers `undefined` where it is written (2026-11-29: both compilers wrote
every `.` as `?.` and the interpreter answered `undefined`, so a value the
types call non-null that was `null` at run time showed as nothing instead
of failing, as it does in Solid; S-surface-22). An arrow's parameter may carry a TypeScript type
(`(v: string) => …`, proposed 2026-11-19): it is TypeScript's alone,
checked in the projection (13 TY-1) and dropped from the JavaScript, for
a library that types what it passes as `unknown`. `:=` after a name is a
write, never a type. A call may carry TypeScript type arguments
(`createStore<Todos>({ items: [] })`, proposed 2026-11-20): a balanced
`<…>` written right after the callee, with no space, and followed
directly by `(`, they are TypeScript's alone too, for a generic whose
argument leaves nothing to infer (`[]` would be `never[]`). The list may
span lines (revised 2026-11-21), so a formatter that breaks a long type
does not change what the call is; `a < b`, with a space, stays a
comparison. What the brackets hold must be TypeScript type arguments from
end to end (revised 2026-11-21, after a second review): a comma-separated
list that TypeScript's type grammar consumes completely — references with
their own arguments, unions and intersections, indexed access, arrays and
tuples, object types (members ending at `,`, `;` or a line break), function
and constructor types, conditional types, `keyof`, `typeof`, `infer`,
literal types (a `-` only before a number) and template literal types
(each `${…}` a type itself). Anything else is comparisons, as TypeScript
falls back to them: `a<b && c>(d)`, `a<b + c>(d)`, `a<b ? c : d>(d)` and
`a<b[c+1]>(d)` (an index holding an addition is not an indexed access
type), ``a<`x${c+1}`>(d)`` and `a<-"1">(d)` are all `a < …` compared with `(d)` (S-surface-7). The decision no
longer rests on a list of operators a type never has, which could miss an
expression inside brackets. Nor is a list type arguments where every name in
it is a value's: `a<b>(c)`, `a<b.c>(d)` and `f(a<b, c>(d))` are comparisons
where the module binds `b` and `c` (an import binds its name), and `a<1>(c)`
and `a<"x">(c)`, which name nothing, are always (revised 2026-11-24: they
were calls, of a program that compared). A list with a name that is no
value's (`f<string>(x)`, `f<Todos>(x)`) compared would be `UNBOUND`.

A line break ends a declaration or a statement, except before a line that
begins with `.name` or `?.` (2026-11-28): that line is the next step of
the member chain before it, as a formatter breaks a long chain
(`xs\n  .filter(f)\n  .map(g)`), in either scope; comments and blank
lines may stand between. No line of .rx could begin so before, so no
program changes meaning; a `.` before a digit (`.5`) or a spread (`...`)
is no step. Both parsers ended the declaration at the break and refused
the next line (solidjs/reactivescript#98 took the same form, d103f958;
S-surface-18).

A line that begins with `?` (not `?.`, not `??`) continues the expression
before it as a choice (2026-12-02, the seventh review's b02): Prettier's
layout of a long one, `cond\n  ? a\n  : b`, which TypeScript reads as one
expression; the line with its `:` could already begin with it. No line of
.rx could begin with `?` before. Both parsers ended the declaration at the
break (`expected '}' near '? cols'`); tree-sitter's grammar already read it,
as JavaScript's does (S-surface-23).

Added:

| form | meaning | rule |
| --- | --- | --- |
| `await e` | the answer to `e`'s flight; absent until it lands | R-1 |
| `await e -> v` | the same, with `v` as the first paint | R-7 |
| `await* e`, `await* e -> v` | the latest answer of an async iterable (a stream), with a first paint | ST-6b, R-7 |
| `pre x`, `pre x -> init` | `x`'s value in the previous instant | C-2 |
| `peek(e)` | `e` read without subscribing | E-? (untrack) |
| `pending? e`, `latest e` | the verdict of the reads inside `e`; the value `e` is moving toward — both take a **unary** operand: `pending? a || b` is `(pending? a) || b`, `latest x * 2` is `(latest x) * 2` | R-9, H-9 |
| `c ? a : b` | TS's conditional, lazy: only the selected arm is an input | E-11 |
| `draft(e) { … }` | a copy of `e` written along `d` | ST-3 |
| `x => e`, `(a, b) => e`, `() => { … }` | arrow functions; a statement body only in imperative scope | SC-3 |
| `[...xs, y]`, `{ ...o, k: v }`, `{ id }` | spread, shorthand properties (computed keys `{ [k]: v }`: not yet in `ref/`) | — |
| `f(...xs)`, `new C(...xs)` | a spread argument (2026-12-05, re-check 10's R10-3): where the callee is JavaScript's or a built-in; where a place has a rule of its own, `ARGUMENT_COUNT` | AC-1f, 02 W-1a |
| `a ?? b` | nullish coalescing (absence propagates like `\|\|`) | R-5 |
| `` `a ${e} b` `` | template literal | — |
| `o?.k`, `xs.map(f)` | optional chaining, method calls | — |
| `===` / `!==` | accepted as `==` / `!=` | E-6 |
| `use name` | the nearest provision above (a unary form: `(use x) == y`) | RG-7 |
| `type T = …` | a TS type declaration, kept as text | — |
| `throw e` | a failure, in either scope: `x > 0 ? x : throw BadInput(x)` (TC39's throw expression) | R-f-3 |
| `await e catch (x: A \| B) => alt` | `alt` is the answer when the promise rejects with `A` or `B`; `catch (x) =>` takes every class; only after an `await` (`CATCH_NOT_ON_AWAIT`) | R-f-4 |

`await` may appear anywhere in an expression of reactive scope — an
equation, a reader `{…}`, an attribute or prop, an `if` condition, a `for`
collection, an effect's input, a provision; the compiler lifts each one to
its own flight (04 R-1), asked only while the conditions that reach it hold
(E-11; S-await-1). So may it in what an instantiating fn answers, an
equation of its call's region (RG-6a). A closure of reactive scope, and a
fn that declares nothing (lifted into what calls it, E-9), have no flight
of their own: an `await` there is `AWAIT_IN_EXPRESSION` (2026-11-24;
S-await-2) — such a fn answers the promise, and its call is awaited. In
imperative scope a run suspends only at a statement
(06 AC-1): `await e`, `let v = await e`, either followed by `catch (x: C)
=> alt`. `yield` is not an expression; a stream is `await*`.

### 3a. Strings (2026-11-28)

A quoted string and a template cook their escapes as an ES module does
(strict mode): `\n \t \r \b \f \v \0`, `\'`, `\"`, `` \` ``, `\$`, `\\`,
`\xHH`, `\uHHHH` (a high and a low surrogate written in a row are one
character), `\u{H…}` up to `10FFFF`, and a line continuation (a backslash
before a line end is nothing). A backslash before any other character is
that character (`"\q"` is `"q"`). A template's own line end is `\n`, as
JavaScript cooks `\r\n` and `\r`. What JavaScript refuses in a module is
`PARSE`, at the backslash: `\x` or `\u` without their digits, a code point
past `10FFFF`, a legacy octal escape (`\01`, `\7`), `\8` and `\9`, and a
quoted string that runs past its line (a template may).

One refusal is ours: a lone surrogate (`"\uD800"`, `"\u{DC00}"`) is
`PARSE`. Rust's strings, which the compiler's are, cannot hold one, and a
page shows it as `�`; a pair, or the code point in braces, is the
character.

An attribute's quoted value is not a string expression but JSX's
attribute text, as Solid's compiler reads it: what is written between the
quotes, no escape cooked, so `<input pattern="\d+">` keeps its backslash;
`pattern={"\\d+"}` is the same value as an expression.

*Why (2026-11-28).* Both parsers dropped every backslash and kept the
character after it: `"a\nb"` was the text `anb` and `"\x41"` was `x41`,
silently — the emitters quote what the parser read, so the crate and ref
agreed and nothing flagged it. solidjs/reactivescript#98 (5fc18a64) found
it. The rule is JavaScript's because a `.rx` string is read by people who
write JavaScript, and the compiled module is JavaScript: a string that
means one thing in each would be the worst of both. S-surface-15.

### 3b. Numbers and regular expressions (2026-11-29)

A number literal is read as an ES module reads it: decimal digits with an
optional fraction and exponent (`1e3`, `1E-1`, `.5`, `5.`, `2.e1`), `0x`,
`0o` and `0b` integers, `_` between two digits (`1_000`, `0x1F_FF`), and a
BigInt (`1n`, `0xFFn`: an integer with `n`, a value of its own type). What
JavaScript refuses in a module is `PARSE`, where it is written: a legacy
octal (`005`, `09`), a separator that is not between two digits (`1__0`,
`0_1`, `1_`), a prefix or an exponent without digits (`0x`, `1e`), and a
name or a digit right after a number (`10._1`, `3in`, `0b12`). A number
past the largest is `Infinity` (`1e400`), as JavaScript reads it.

A regular expression literal (`/a+b/g`) is read where an operand begins,
up to the `/` that is neither escaped nor in a class, on its line, with its
flags; a pattern or flags JavaScript refuses before it runs are `PARSE`.
It is a new object each time it is evaluated, as in JavaScript.

*Why (2026-11-29).* Both parsers read a number with one pattern,
`\d[\d_]*(\.\d+)?`: `2.e1` was `2 .e1`, a member read (undefined), and
`2.e-1` was NaN — a silent wrong value, in every target, both checkers
agreeing; `005` was 5 and `1__0` was 10; and every other form was refused.
`ref/test262` found it (ba184b6f). S-surface-20.

## 4. Markup (02 §V, 03)

A reactive block is declarations, then markup. JSX elements are verbatim:
attributes are equations, children are readers, components are applied as
`<Name prop={e}>…</Name>` (RG-4).

```rx
<section class={theme}>
  <h1>{user.name}</h1>
  {if open {
    <Panel items={rows} />
  } else {
    <p>closed</p>
  }}
  {for row in rows {
    source hits := 0
    <li onClick={() => { hits := hits + 1 }}>{row.name} {hits}</li>
  }}
  {loading on(id) fallback { <Spinner/> } {
    <Details data={await fetchDetails(id)} />
  }}
  {errored fallback(e) { <p>{e.message}</p> } {
    <Risky/>
  }}
</section>
```

- `{if}`, `{for}`, `{loading}`, `{errored}`, `{portal}` are braced inside an
  element and bare at block level. `portal to(e) { … }` renders into `e`
  (RG-8). Each block is a region: declarations, then markup
  (RG-1, RG-2, RG-5). `if x { … }` narrows `x` inside (RG-1c).
- `{...e}` among the attributes is a spread, as JSX's: every field of `e`
  (on an element, `children` among them: they are its content where it
  writes none of its own, `<div {...props} />`).
  A field `e` has is given, `undefined` too; one it does not have is not,
  and what was written before it stands (S-surface-13).
  Parts merge in order and the last one that has a field wins (Solid's
  `merge`), so an attribute after the spread overrides it and one before
  it is a default. A spread is an equation like any attribute: its fields
  keep updating. On a component it is passed, not read: its fields are
  read where the component reads its props, and its failures and holds go
  where any of those reads go (R-2, R-f-5). On an HTML element it is read
  where the element is (S-surface-5).
- `for x in e` keys rows by identity, or by the collection's `key` (ST-4b).
  `for (x, i) in e` (2026-11-29) names the row's index as well: RG-2b's
  equation, where the row stands among the rows `e` gives now — it follows
  a move, and nothing writes it (`WRITE_TO_NON_SOURCE`). Lowered to Solid's
  `<For>` index accessor (S-for-index). Asked for by the second newcomer
  test (entry 9): a keyed list edited in place needed a component of its
  own and a `findIndex` in each handler.
- `<>…</>` is a fragment: its children, in its place. An empty one renders
  nothing (2026-11-28: the crate wrote it as the text `null`;
  solidjs/reactivescript#98, S-surface-16). Among an element's children a
  fragment is lowered as its children, since Solid's DOM compiler takes no
  fragment inside an element.
- Text follows Solid's JSX (revised 2026-11-28): a run of text between two
  nodes is read as Solid's compiler reads it (Babel's `trimWhitespace`).
  Where the run holds a line break, each line after the first loses its
  leading white space, a line of white space alone goes, and the lines
  left are joined by one space; then every run of white space is one
  space. So same-line white space is text, at an element's edge too
  (`<span> · note</span>`, `{n} </b>`), and the indentation and line
  breaks between elements are not. Write `{" "}` where a space is wanted
  between elements on two lines. (Until 2026-11-28 a line's leading and
  trailing white space was not text, which JSX keeps: `<span> · note`
  lost its space, and `{d} </label>` its trailing one;
  solidjs/reactivescript#98 found it, S-surface-17. S-context-2's and
  S-module-45's frames gained the space their programs write.) A space
  between two cells on one line is text inside a `<tr>`, which Solid's
  compiler refuses as HTML does. (The first parser made every run of whitespace
  between nodes a space; Solid's compiler — which lowers the views, 10 —
  rejected the text it put inside a `<tr>`, which HTML forbids, and
  S-app-users found it. 140 frames in 15 scenarios lost spaces that were
  only formatting.)
- `errored fallback(e)` binds the error value; `fallback` without a
  parameter ignores it. `fallback(e: A | B)` takes only those classes;
  others pass to the boundary above (R-f-4). `fallback(e: Panic)` takes
  only panics (R-f-10) — the root boundary that leaves every failure to the
  panes.

- **`ref` (proposed 2026-11-18).** `<div ref={el => { scroller := el }}>`:
  Solid calls an element's `ref` once, with the element it made, so its
  closure is a handler's (imperative scope, SC-4): it may write a source.
  That is how an element reaches a JS library, through a callback that reads
  the source (`getScrollElement: () => scroller`, 09 MO-10g). S-module-15.
  A `ref` passed to a JavaScript component is a prop, which the component
  calls when it likes, and is read as the component's declaration says
  (revised 2026-11-21; 09 MO-10g, S-module-28). A component written in
  `.rx` is given `ref` as an element is, a handler (revised 2026-11-26,
  02 SC-4b, S-view-10): inside it the prop is io, so it reaches an element —
  `<input ref={props.ref}>`, `<input {...rest}>` — or is called from
  imperative scope, and nowhere is it called while the view computes.
  Solid calls a `ref` in the pass that makes its element (`ref()`:
  untracked, where a write is a handler's), once, and not again when the
  element goes; what it writes is in the frame that shows the element. A
  server makes no element and calls no `ref` (10 SV-2): its frame is the
  one before. A `ref` reads the screen as the pass found it: none sees what
  another `ref` of the same pass wrote (02 SC-4c, S-server-8), as Solid did
  until 2.0.0-rc.21, rendered and hydrated alike. Solid since rc.22 shows an
  earlier `ref`'s write to a `ref` in a `for` row or an `if` (10 DV-28a,
  recorded, not followed; its hydrated half, DV-28b, is fixed on Solid main
  510bb8d01). A `ref` that counts writes by a function
  of the value (`n := v => v + 1`, W-6), which composes whatever the order;
  what needs two `ref`s' elements reads them in an effect.

*Words that are names too (2026-11-26).* `on` (after `loading`) and `from` (in an `import`) are words only where the
grammar reads them: anywhere else they are names — `on = !off`, `{ from, to } = props`. They were reserved, and a
declaration so named was "expected a declaration or markup".

## 5. Imperative scope (02 SC-2, 06 AC)

Imperative scope is: an `effect`'s apply block, an `action` body, and any
arrow function written in imperative scope or as an element's event handler.

```rx
<button onClick={() => { count := count + 1 }}>+</button>

effect (count) {
  document.title = `${$0}`           // io: a plain JS statement; `$0` is `count`'s value for this run
  return () => { … }                 // the cleanup (O-2); a closure as the last expression is the same
}

action rename(n: string) {
  guess user.name := n          // AC-3: only here
  let saved = await api.rename(n)    // AC-1: a hold-safe suspension
  user := saved
}

action { refresh user; affects user }   // inline, one run (AC-1)

<button onClick={() => {             // an action without the keyword: it guesses (AC-1b)
  guess liked := true
  try { let r = await api.like(id); liked := r } catch (e) { likeError := e.message }
}}>♥</button>
```

- A write is `target := e`; `target` is a source declared in this region or
  one enclosing it, or a path into one (W-1, O-4). There is no compound
  assignment; `x := f` with `f` a function is a functional write — `f` is
  applied to the slot at the instant, so writes to one slot in one instant
  compose (W-6).
- `let` (or `const`) declares an imperative local; `if (c) { … } else { … }`,
  `switch` (below), `return`, `try { … } catch (e) { … } finally { … }`,
  `throw e` and expression statements are allowed, and the loop `for (const
  x of e) { … }` (below; no C-style `for (…; …; …)`, whose message gives
  the loop over a count's steps, `for (const i of Array.from({ length: n },
  (_, k) => k))`; `while`: not yet in `ref/`);
  reads of reactive names are snapshots of σ (H-10, SC-2), and a snapshot of
  a failing value throws (R-f-7). A rejected `await` throws at the `await`;
  a catch inside an action is still the action's change (AC-7).
  `catch (e: A | B)` takes those classes and rethrows the rest.
  `let r = await save(x) catch (e: Offline) => null` is the statement form
  of the same: a `try` around the `await` whose catch gives `r` (S-await-1).
- **The loop** (ruled 2026-11-22). `for (const x of e) { … }` runs its
  block once for each value `e` holds when the loop starts, `x` a constant
  of that turn (`let` is read as `const`: a loop's variable is never
  reassigned; a `let` the block declares may be, 02 W-1c). It
  compiles to JavaScript's `for … of` over those values, `for (const x of
  [...e])` (closed 2026-11-22: the emitters looped over `e` itself, which
  JavaScript reads as it goes, so a turn that added to the list it looped
  over — a draft's, `d.items.push(…)` — was handed what it had just added,
  and one that always added never ended; the interpreter already took the
  values first). This is the rule of every run: nothing a run writes is
  seen by that run (W-3, W-4), a loop's turns included, and it is what the
  run's checks assume when they read a loop as a body run again. It costs
  one array per loop, and `e` is read to its end before the first turn, so
  it is a finite collection. Being a statement, its
  body is the scope it is written in — the same run, the same change, the
  same `return` — which a closure handed to `forEach` is not: the body may
  `await` in an action (a hold-safe suspension, AC-1), end the run with
  `return`, and name what a closure may not capture, a library's draft (09
  MO-10i: `for (const t of d.items) { t.done := true }`). The run's
  checks read a loop as a body that may not run, run once, or run again
  over what its last turn wrote: `for (const x of xs) { total := total +
  x }` reads `total` after the change wrote it (`STALE_OWN_READ`, AC-1d),
  and `total := t => t + x` composes (W-6). `for x in e` in a view is the
  other form (§4), a region per row. S-surface-10.
- **A local written again** (2026-11-29, 02 W-1c). `let s = 0; for (const
  x of xs) { s := s + x }; total := s` — a `let` that holds a primitive is
  written with `:=` by its own block's statements: the handler's own value,
  no state (the final review, F6: it was `WRITE_TO_NON_SOURCE`, whose
  message pointed at O-4's actions). `:=` and not `=`: `=` declares in
  `.rx`, and `:=` is the one way anything is written.
- **`switch`** (2026-11-29). JavaScript's: `switch (e) { case a: case b: …
  break; default: … }`, a case's statements in braces or not. It is read as
  the `if … else if …` it is — what it compares read once (a path as it is,
  so TypeScript narrows it in each case; anything else bound to a local
  first), each case's value compared with `===` (E-6) in order, `default`
  the `else` wherever it is written — so every stage reads an `if`. There
  is no fall-through but between empty cases: a case with statements ends
  with `break`, `return` or `throw`, and a case that would run on into the
  next is `PARSE` (in JavaScript it runs on, silently); `break` is a case's
  last statement, and no other jump. S-handler-locals.
- **No `break` or `continue` in a loop** (2026-11-29; the second review's
  N9). `for (const x of xs) { … }` runs each of its turns: a `break` or a
  `continue` standing as a statement is `PARSE`, with what to write — the
  rest of the turns under a condition (`let done = false`, `if (!done) { …
  done := true }`), or the list asked for what the loop looks for
  (`xs.find(…)`, `xs.some(…)`, `xs.findIndex(…)`). They were read as names
  and refused as `UNBOUND break is not declared here`. *Not taken, and why
  it is not a ruling against them:* the model allows both — the run's
  checks read a loop as a body that may not run, run once, or run again
  (above), and a turn cut short is inside that reading, as a conditional
  `return` in a body already is. What they need is a statement in each of
  the six places a loop is read (both parsers, both checkers' run
  analyses, the interpreter, the oracle's lowering and both emitters, the
  projection), with W-1a's turns and AC-1's hold-safety re-read for a turn
  that ends early, and the scenarios that hold all of it; that was not done
  in the round that found the message. Until it is, the message says what
  to write.
- **Four more habits said where they fail** (2026-11-29; N9): a `switch` as
  a fn's body (`fn reduce(n, a) { switch (a.type) { … } }`: a fn's body is
  an expression), TypeScript's non-null `x!.f`, a closure's parameter
  written as a pattern (`([k, v]) => …`), and a loop's variable written as
  one (`for (const { tags } of todos)`) each end a `PARSE` message with the
  form .rx writes; `new Set<number>()` and `new Intl.NumberFormat(…)` say
  what is wrong with them (a type argument at `new`; a member of a
  namespace) in place of "`new Set` is written with its arguments"; and
  `encodeURIComponent` and its three kin are named as the JavaScript
  globals they are.
  *A closure's pattern, printed whole (2026-12-04, round G, re-check 17's
  c03).* For TanStack's documented `queryFn: ({ pageParam }) =>
  fetchPhotos(pageParam)` the message printed the array pattern's example,
  not an edit of the line. Where the parameter is a pattern of names (nested
  ones too; no default, rest or quoted key) and the closure ends on its line,
  both parsers now print that closure with one name, `(ctx) =>
  fetchPhotos(ctx.pageParam)` (`([k, v]) => k + v` as `(kv) => kv[0] +
  kv[1]`; a name the body has is passed over, `ctx2`), with the text it
  replaces. *Not taken: accepting the pattern,* as a `fn`'s parameter is
  (`fn f({ x, y }: P)`, whose names are equations of the body): an
  expression body has no statements to bind them in, so both parsers would
  substitute each name's path into the body over every kind of node, and the
  crate's tree has no rewriting walk to do it with — a large change for a
  spelling the printed edit already pastes. `compiler/test/told.mjs`.
- **`as`** (2026-11-29). `e as T` is written in imperative code — a
  handler, an action, an effect's apply block, a server function — where
  a DOM event's target is typed by it (`(e.target as
  HTMLInputElement).value`): TypeScript's, read by the projection alone,
  every other stage reading `e`. In reactive scope (an equation, the view,
  a fn's body, a draft block) it stays a parse error, whose message says
  where it is written: there a value has the type it was made with (§2),
  which a type written where it is declared says. *A value written out
  is made right there (2026-12-03, re-check 16's app c01):* after a list, a
  record or a literal, `as T` is read in any scope — `{for col in ["todo",
  "doing", "done"] as Col[] {`, `sizes = { small: 1, large: 2 } as const` —
  by the projection alone, as in imperative code. It was PARSE with a
  template for a fix ("give the type where the value is declared"), which
  for a list written in the view names no line to write. Nothing is
  claimed of a value the program did not make there: `n as string` stays
  refused in reactive scope. S-as-literal.
- An action catches every failure its body can produce (R-f-6): there is
  no one after the body to catch it.
- An arrow that guesses, declares `affects`, or both writes and awaits is
  an action (06 AC-1b); an `effect`'s apply block never is. In such an
  arrow a plain write before an `await` is `HELD_WRITE` (AC-1c): make it
  `guess` if it is ephemeral state that shows while the work runs,
  `onFlush(() => { … })` if it is a reset that lands now, or declare the
  action to hold it on purpose. In every run, reading a source the run's
  own change wrote is `STALE_OWN_READ` (AC-1d): keep the value in a local.
  A plain write after an `await` computed from the same source as read
  before it is `STALE_WRITE_BACK` (AC-1e): write functionally, `x := v => …`.
- `await` in an action body suspends the run and keeps its change open; in
  a plain run it ends the change (the continuation is a new one). A plain
  run that awaits writes nothing, or it would be an action.
- A handler that launches an action and also writes (`() => { draft := "";
  send() }`) makes one change: the handler's plain writes are adopted by the
  action and held with it (AC-1). Writes that should land now go in a
  separate instant (a separate event, or `onFlush(() => { draft := "" })`:
  02 EF-8), or are guesses.
- `onSettled(() => { … })` runs a block once the change this run belongs
  to has committed (02 EF-7): `() => { save(); onSettled(() => toast("Saved")) }`.
  In a component body the same thing is `effect () { … }` (EF-4).
- The optimistic-action idiom, with a spinner:

  ```rx
  action placeOrder() {
    let items = cart.map((r) => ({ ...r }))   // a copy of what is being ordered (06 ST-2d)
    guess cart := []         // the guess shows now (AC-3)
    affects cart                  // `pending? cart` is true until the body ends (AC-5) — the guess alone is verdict-inert
    try {
      let receipt = await checkout(items)
      cart := []                  // the truth; equal confirms silently
    } catch (e) {
      orderError := e.message     // AC-7: lands with the reverted guess, one frame
    }
  }
  ```

  A plain write placed *before* the `await` commits whatever the body does
  next (AC-1, DV-2): only the guess reverts. Put the truth after the
  `await`, inside the `try`, and report failure from the `catch` (AC-7,
  R-f-6). An optimistic write over a *structured* question source is a
  root write (functional or whole); path targets are not in `ref/` yet.
- `refresh x`, `affects x`, `guess x := e` are statements (AC-3..5).

## 6. Components (RG-4)

```rx
component Card(props: { title: string; children: View }) {
  source open := false
  <div class="card" onClick={() => { open := !open }}>
    <h2>{props.title}</h2>
    {if open { props.children }}
  </div>
}
```

- `props` is a structured value; reading `props.x` tracks the caller's
  equation for `x`. `props.children` is a `View`, shown by reading it.
- A component that shows what it is given with what it knows takes a view
  (RG-4c): `props: { children: (s: { on: boolean }) => View }` (or `View | (…)`,
  for plain content as well), shown as `<props.children on={lit} />`, given as `<Toggle>{view (s) { {s.on ? "on" : "off"} }}</Toggle>`.
- A component is applied only in markup. It returns nothing.

## 6b. Scoped styles (ruled 2026-10-24: per component, as TSRX)

```rx
component Card(props) {
  source open := false
  <style>
    .card { border: 1px solid }
    h2 { margin: 0 }
    .card :global(.icon) { opacity: 1 }
  </style>
  <div class="card">
    <h2>{props.title}</h2>
    {if open { <p class="body">{props.children}</p> }}
  </div>
}
```

- **CSS-1 (Where).** A `<style>` is written at the top level of a
  component's view, or of the program's: one per view. Its content is CSS,
  read as raw text — a stylesheet is static, and the grammar has no place
  for an expression in it (bin U). A `<style>` anywhere else (inside an
  element, a branch, a `for` body, a `loading` or `errored` region), or a
  second one, is `STYLE_PLACEMENT` (bin S). TSRX takes a stylesheet
  anywhere in its owner, refuses a second, and silently drops one in an
  `@for` body or an `@pending` branch; here, where it is written is what
  it scopes. A `<style>` takes no attributes.
- **CSS-2 (What it scopes).** Every HTML element of the view — through
  `if`, `for`, `loading` and `errored`, bodies and fallbacks alike, and the
  children the view passes to a component — carries the view's scope class.
  A component's body is its own view, with its own stylesheet or none.
  Children belong to the view that wrote them, wherever the component
  places them.
- **CSS-2a (A rule for another component's elements) — 2026-11-28.** A
  class (`.when`) or an element type (`td`) that a component's stylesheet
  names, that the component's own markup does not have and another
  component of the same module does, is `STYLE_SCOPE` (bin S): by CSS-2
  that rule styles nothing, and CSS-3 prunes it without a word. Its own
  markup is its view and every element written in it (an equation's
  markup too); a part inside `:global(…)` is not judged, nor is an
  at-rule's prelude. Where an element of the component computes its class
  from what is not a literal (`class={kind}`, a spread), the classes it
  may have are not known, and no class of that stylesheet is judged; its
  element types still are. Only another component of the module is
  looked at: a rule that names nothing anywhere is CSS-3's to prune, and
  a rule for an imported component's elements is out of sight. The fix is
  the rule in the other component's `<style>`, or a class map passed to
  it (CSS-5). (solidjs/reactivescript#98 found it, a5e90309: our own
  `examples/notes/ui.rx` had `td` and `.when` in NoteList's style, for
  Row's elements; #98 judges classes only. S-surface-19.)
- **CSS-3 (The stylesheet).** TSRX's engine, unchanged (`tsrx::style` in
  Solid's compiler; 11 CP-1d): selectors are scoped to the class
  (`tsrx-` and eight hex digits of the module, the style's position and its
  text), `:global(…)` leaves a selector or part of one unscoped, a selector
  no element of the view can match is pruned, `@keyframes` names are local.
  A region is matched conservatively, as TSRX matches its control flow.
- **CSS-4 (Output).** The `<style>` is removed from the view; the module's
  stylesheet is returned beside its JavaScript, for the bundler to emit.
  Nothing is inserted at run time on either side, so the served page and
  the hydrated page use one stylesheet and the same classes (SV-7).
- **CSS-5 (A class map is a value).** [2026-10-25] `styles = <style>…</style>`
  — a `<style>` in expression position — is TSRX's style expression: a
  constant record from each standalone class of the stylesheet (a
  top-level rule whose selectors are each one class, `.a` or `.a, .b`) to
  that class with the stylesheet's own scope class, `"tsrx-… a"`. Its
  rules are scoped to that class; any other rule is pruned, as TSRX does.
  It is how a view styles an element it does not own: scoping stops at a
  component, so the parent passes `class={styles.a}` to the child, which
  puts it on its element. It is a constant, so it may be declared at a
  module's top level, and its type is its classes (`{ readonly a: string }`:
  a misspelt class is a type error, TY). TSRX's other form,
  `<style ref={styles}>`, assigns the view's class map into a variable;
  a name here is bound once, by its declaration, so it is not adopted
  (a parse error naming CSS-5). A view that wants both writes its own
  `<style>` and a class map beside it.

Executable: S-surface-2, S-surface-3 (the compiled runner checks the
stylesheet).

## 7. Worked ports

S-solid-8:

```rx
export default component App() {
  source x := 0
  action save() { try { x := 1; await api.save() } catch {} }   // R-f-6: a failed save ends the body; `x` commits (DV-2)
  <div>
    <p>{x}</p> <p>latest {latest x}</p>
    <p>{pending? x ? "saving" : "idle"}</p>
    <button onClick={() => { save() }}>save</button>
  </div>
}
```

S-solid-26 (rows 4–7):

```rx
export default component App() {
  source id := 1
  user = await fetchUser(id)
  action reload() { try { affects user; refresh user; await gate() } catch {} }

  errored fallback(e) { <p>{e.message}</p> } {      // R-f-5: `fetchUser` can reject
    {loading fallback { <p>…</p> } {
      <p>{user.name}</p> <p>{pending? user ? "updating" : ""}</p>
    }}
  }
}
```

S-store-3:

```rx
export default component App() {
  source rows := [{ id: 1, name: "a" }, { id: 2, name: "b" }]
  view key id = map(rows, r => ({ id: r.id, name: r.name + "!" }))

  {for r in view {
    effect (r.name) { log(r.id, $0) }
    <p>{r.name}</p>
  }}
}
```

## 8. Failures (04 R-f)

```rx
import pure { fetchUser } from "./api"           // its promises reject with `Error` (R-f-8)
error BadId(id: number) => `bad id ${id}`
error NotFound(id: number) => `no user ${id}`

source id := 1
user = id > 0 ? await fetchUser(id) : throw BadId(id)   // fails(Error | BadId)
name = user == null ? throw NotFound(id) : user.name     // fails(Error | BadId | NotFound)

errored fallback(e) { <p>down: {e.message}</p> } {       // the rest: Error
  {errored fallback(e: BadId) { <p>{e.message}</p> } {   // BadId only; others pass up
    <p>{name catch (e: NotFound) => "(nobody)"}</p>      // NotFound becomes a value
  }}
}

action rename(n: string) {
  try { await saveUser(id, n) }
  catch (e) { saveError := e.message }                    // R-f-6: required — nothing after the body could catch
}
```

Remove any of the three discharges and the program is refused
(`UNHANDLED_FAILURE`); drop the action's `catch` and it is refused
(`UNCAUGHT_ACTION_FAILURE`). A JS function that throws synchronously is a
panic: not tracked, still caught at run time (R-f-3).

## 9. Grammar sketch

```
Module    ::= Import* Decl*                                          -- no markup: a view is a component's (MO-1c)
Import    ::= "import" "pure"? ("{" (Name ("as" Name)?),* "}" | Name) "from" String ("fails" Classes)?
Classes   ::= Name ("|" Name)*                                       -- error classes (R-f-1); `Error` is every class
Decl      ::= "export"? Decl' | "export" "default" Component        -- the entry's default component is the mounted view
Decl'     ::= "source" Name Type? ("key" Name)? (":=" | "=") Expr
            | ("type" | "interface") Name …                        -- kept as text
            | "context" Name (":" "source"? Type)? ("=" Expr)?            -- RG-7a; `source`: SOURCE_CONTEXT (RG-7c withdrawn)
            | "provide" Name "=" Expr                                  -- Name: a context
            | "deferred"? Name Type? ("key" Name)? "=" Expr
            | Pattern "=" Expr                                     -- RG-4b: one equation per name, a projection of Expr
            | "effect" "(" (Expr ("," Expr)*)? ")" Block           -- no inputs: EF-4
            | "fn" Name "(" Params ")" Type? ("=>" Expr | "{" Decl* Expr "}")
            | "action" Name "(" Params ")" Block
            | "component" Name "(" (Name | ObjPattern) Type? ")" "{" RBlock "}"   -- a pattern projects props (RG-4b)
            | "error" Name ("(" Params ")")? ("=>" Expr)?                -- R-f-1
Pattern   ::= ObjPattern | "[" (Bind? ",")* (Bind | "..." Name)? "]"   -- an array rest: the items after
ObjPattern ::= "{" (Name (":" Bind | ("=" Expr)?)) ,* ("..." Name)? "}"   -- an object rest: Solid's `omit` of the named keys
Bind      ::= (Name | Pattern) ("=" Expr)?                           -- a default applies when the field is `undefined`
RBlock    ::= Decl* Markup*
Markup    ::= JSXElement | "{" Expr "}" | Control
Control   ::= "if" Expr "{" RBlock "}" ("else" ("{" RBlock "}" | Control))?   -- `else if c {…}` is `else { if c {…} }`
            | "for" Name "in" Expr "{" RBlock "}"
            | "loading" ("on" "(" Expr ")")? "fallback" "{" RBlock "}" "{" RBlock "}"
            | "errored" "fallback" ("(" Name (":" Classes)? ")")? "{" RBlock "}" "{" RBlock "}"
Block     ::= "{" Stmt* "}"
Stmt      ::= Target ":=" Expr | "guess" Target ":=" Expr      -- Target `use` Name Path: WRITE_TO_NON_SOURCE (O-4)
            | "refresh" Name | "affects" Name | "action" Block
            | ("let" | "const") (Name Type? | Pattern) "=" Expr           -- a pattern: one snapshot local per name, as in JS
            | "if" "(" Expr ")" (Block | Stmt) ("else" (Block | Stmt))?
            | "try" Block ("catch" ("(" Name (":" Classes)? ")")? Block)? ("finally" Block)?
            | "throw" Expr | "return" Expr? | Expr
Expr      ::= TSExpr with §3's removals and additions
            | "throw" Unary | Expr "catch" ("(" Name (":" Classes)? ")")? "=>" Expr   -- R-f-3/4; catch is the loosest form
```

---

## Decisions (all ruled; the last open ones 2026-10-26)

1. **File = module** (ruled 2026-10-22), components declared with
   `component`, exported with `export`.
2. **`source` / `=` / `:=`** kept over `let`/`const` (ruled 2026-10-22):
   `let`/`const` would still need `=` beside `:=`, because a derived `let`
   (`source x = e`, ST-5) exists — so the keywords would not carry the
   distinction and the operators would anyway. `source` names the one kind
   of binding that can be written; `=` vs `:=` says whether it starts from
   a question or a value.
3. **TS expression grammar verbatim**, with the removal list in §3. No
   `yield`; streams are `await*` (ruled 2026-10-22).
4. **`c ? a : b` is the one conditional expression** (ruled 2026-10-26;
   E-11): `if` is a markup region and a statement, never an expression.
5. **Imports are `io` unless `import pure`** (ruled 2026-10-22; R-io-4).
   `pure` is the only taint keyword and points one way.
6. **Event handlers are JSX attributes** (`onClick={() => { … }}`), the
   arrow being imperative scope (ruled 2026-10-22). No `on:click` form.
7. **`errored fallback(e)`** binds the error; `loading on(e)` (ruled
   2026-10-22).
8. **File extension `.rx`** (ruled 2026-10-22; `.rsx` is also free, `.rxs`
   is ooRexx's).
9. **DV-2** ruled 2026-10-22: a failed action's held writes commit; only
   its optimistic state reverts (AC-1). Since R-f-6, only a panic reaches it.
10. **The `fails` row** (ruled 2026-10-23): an undischarged failure at a
    reader is a compile error; an action must catch in its body; a JS
    promise fails with `Error`, narrowable at the import (`fails A | B`).
11. **`throw`, not `raise`** (ruled 2026-10-26): one word for a failure in
    both scopes — TS's statement, and TC39's throw expression in reactive
    scope. The class is read off the operand (R-f-3).
12. **`e catch (x: A | B) => alt`** (ruled 2026-10-26): a failure becomes a value without a region. Looser than every
    operator, so `c ? a : b catch …` catches the conditional.
13. **Contexts are declared** (ruled 2026-10-23): `context x: T [= d]`;
    `provide`/`use` name the declaration (RG-7). Keyword `context`, and
    defaults, ruled 2026-10-26. (`source` contexts withdrawn 2026-10-31, O-4.)

14. **One `catch` per `try`** (ruled 2026-10-25): TypeScript's statement
    form; a typed `catch (e: A)` rethrows other classes (AC-7), and two
    kinds of failure handled differently nest two `try`s (examples/notes).
15. **The entry is `export default component App`** (ruled 2026-10-25):
    no markup at a module's top level. Module-level state stays, as app
    state (MO-1b, SV-4); weighed against components-only state, which would
    force a provider component for every shared store and buys no SSR
    safety, since a module is already instantiated per request.
16. **In imperative scope, `await` is a statement** (taken by default
    2026-10-26, veto here): `await e` or `let v = await e`, either with a
    `catch (x: C) => alt` (06 AC-1, which already said a run suspends only
    there); elsewhere `AWAIT_IN_EXPRESSION`. In reactive scope `await` goes
    anywhere (§3). The alternative is JavaScript's rule — an `await` inside
    any imperative expression. The compiler lowers that today (a body is a
    generator), but the order of a statement's other reads around the
    suspension becomes part of the semantics (each is a snapshot of σ, H-10,
    taken before or after the instant the await opens), and the reference
    interpreter would need a continuation per expression. Binding first
    keeps every snapshot on one side of the suspension.
17. **Inferred actions** (ruled 2026-10-28): an arrow whose body guesses,
    declares `affects`, or writes and awaits is an action without the
    keyword (06 AC-1b), with two checks that keep the hold visible:
    `HELD_WRITE` for an early write in such a body (AC-1c) and
    `STALE_OWN_READ` for a read of a run's own write anywhere (AC-1d).
    Weighed against keeping `action` explicit: agents in the AI eval wrote
    server writes as plain async handlers with hand-made counters, which
    worked only because the handler's `await` committed the counter; the
    compiler sees every `await` (decision 16), so it can hold the run as
    Solid would and refuse the code that would then break. An `effect`'s
    apply block is not inferred (its return is the cleanup, EF-5). The
    declared `action` stays for names, reuse, and holding a write on
    purpose.
18. **`guess x := e`, not `optimistic x := e`** (ruled 2026-11-11): the
    statement is named for what it writes, a guess (AC-3, H-11), which the
    answer replaces. The word was `optimistic` through 0.1, after Solid's
    `createOptimistic`, which it still lowers to. A guess on state nothing
    will answer reads wrong on its face (`guess saveError := …`: the eval's
    pilot runs wrote that nine times as `optimistic`, `GUESS_NO_QUESTION`).
    (A guess on a `:=` source became legal on 2026-11-20, decision 21, so
    that misuse is now a "while it runs" value that reverts.) `optimistic` is not reserved: Solid's primitive keeps its name, and the
    keyword need not. `source` was weighed against `state`
    and `signal` the same day and kept (decision 2): `signal` reads as atomic
    beside stores, and an equation is state too.
19. **A guess may sit over an equation** (ruled 2026-11-11): `x = e` then
    `guess x := v` in an action, as Solid's `createOptimistic(fn)`, whose
    setter only guesses (06 ST-5c). Requiring `source x = e` to guess was
    stricter than Solid and guarded nothing: a guess is not a write of the
    truth, and a plain `x := v` on an equation stays `WRITE_TO_NON_SOURCE`.
    `source x = e` is for state that is also written as truth. A prop is
    guessed through the child's own equation of it, never `props.x` (O-4).
20. **Destructuring keeps each side's meaning** (ruled 2026-11-11):
    `{ a, b } = e` in a component or module is one equation per name, each a
    projection of `e` that keeps updating (RG-4b), and `component C({ a, b })`
    is the same over `props`; `let { a, b } = e` in imperative code is one
    snapshot local per name, as in JS. So bare `x = e` is always an equation
    and `let x = e` always a snapshot, and only `:=` and `guess` mutate: a
    destructured name is an equation, so `a := v` is `WRITE_TO_NON_SOURCE`.
    Defaults apply on `undefined`, as in JS. A rest is last, as in JS: an
    object rest `{ a, ...rest } = e` is Solid's `omit(e, "a")`, a live view
    of the other fields (`rest.b` stays `e.b`), and an array rest
    `[x, ...rest] = e` is `e.slice(1)`; in a `let`, each is a copy.
21. **A guess may sit over a writable** (ruled 2026-11-20): `guess x := v`
    on a source declared with `:=`, signal or store, and on a source with a
    question that is also written plainly, by path or whole. The truth is
    the writable: plain writes land with the action's change, and the guess
    ends when that change commits, showing them (06 AC-3, S-guess-writable-1
    to -3). Lowers to an optimistic layer derived from the writable
    (`createOptimistic(() => truth())`, `createOptimisticStore(() => truth,
    seed)`). Re-asking after a save (`refresh x`) stays the absolute form;
    a client-owned source over one fetch, written by the action after the
    server accepts, is the same layering with the client keeping the truth.
