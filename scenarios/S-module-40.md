# S-module-40 — multiline public types and reactive bindings

A package can document a context and a factory's options over several lines.
The printed signature must preserve each type, including newlines separating
fields and comment characters inside string literal types. The public alias
keeps its type parameter in the TypeScript declarations.

## Modules

```rx
-- module: ./options.rx
export type Matches<T extends Record<string, string>> = { readonly [K in keyof T]: boolean } & { key: keyof T }
export context state: {
  id: string
  role: "group" | "control"
}
export fn describe(options: {
  id: string
  text: string
}) => options.id + options.text
```

## Program

```rx
import { state, describe } from "./options"
import type { Matches } from "./options"
flags: Matches<{ small: string }> = { small: true, key: "small" }
component Control(props: { text: string; title?: string; count: number }) {
  {
    title: label = "item",
    // Unselected fields stay live in the rest object.
    text,
    ...rest
  } = props
  [
    id,
    /* another } */ kind
  ] = [(use state).id, (use state).role]
  <p>{describe({ id, text })} {kind} {label} {rest.count} {flags.key}</p>
}
source n := 0
export default component App() {
  provide state = { id: "x", role: "group" }
  <Control text="ok" count={n} />
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `xok group item 0 small` |
| 1 | handler `n := 1` | `xok group item 1 small` |
