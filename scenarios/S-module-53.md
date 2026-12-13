# S-module-53 — a declaration's types from another module are `import(…)` types

Rules exercised: MO-14, MO-8x. Only a host declaration imports (the components its view names); in the declaration
of a JS module, `import { StoryTypes } from "./types.ts"` was read and dropped without a word, and every row that named
`StoryTypes` failed later, at line 1, as a type the declaration could not find (a newcomer's port, 2026-11-29). The
import is refused where it is written, naming the spelling that works: an alias of the file, `export type StoryTypes =
import("./types.ts").StoryTypes`.

## Modules

```rx
-- module: ./good.d.rx
export type Kind = import("./types.ts").Kind
export pure fn label(kind: Kind): string
```

```rx
-- module: ./bad.d.rx
import { Kind } from "./types.ts"
export pure fn label(kind: Kind): string
```

## Program

```rx
import { label } from "./good"
export default component App() {
  <p>{label("top")}</p>
}
```

## Rejected variants

```rx
-- reject: PARSE
import { label } from "./bad"
export default component App() {
  <p>{label("top")}</p>
}
```
