# S-module-35 — Type edges do not initialize a module

Rules: MO-1, MO-3, MO-5, MO-6.

## Modules

```rx
-- module: ./forms/index.rx
export type { Form as Draft } from "./form"
export { title } from "./title"
```

```rx
-- module: ./forms/form.rx
import type { Field } from "./field"
import { title } from "./index"
export type Form = { field: Field }
effect (title) { log(title) }
```

```rx
-- module: ./forms/field.rx
import type { Form } from "./form"
export type Field = { text: string; parent?: Form }
```

```rx
-- module: ./forms/title.rx
export title = "Draft"
```

```rx
-- module: ./a.rx
export a = 1
export { b as title } from "./b"
```

```rx
-- module: ./b.rx
export b = 2
export { a } from "./a"
```

## Program

```rx
import type { Draft as Entry } from "./forms"
import { title, Draft as LegacyDraft } from "./forms"
export default component App() {
  source draft: Entry := { field: { text: "tea" } }
  <p>{title} {draft.field.text}</p>
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `Draft tea` |

## Rejected variants

```rx
-- reject: NOT_EXPORTED
import type { title } from "./forms"
export default component App() { <p /> }
```

```rx
-- reject: UNBOUND
import type { Draft } from "./forms"
export default component App() { <p>{Draft}</p> }
```

```rx
-- reject: MODULE_CYCLE
import { title } from "./a"
export default component App() { <p>{title}</p> }
```
