# S-module-51 — reusable native context helpers

Rules RG-6, RG-7b, MO-3. The call site supplies the owner, including
through a helper declared later and through a barrel. A helper with a
context default can also be used outside a provider.

## Modules

```rx
-- module: ./control.rx
export context Form: { name: string }
export context Actions: { run: () => void }
export fn useCommands() => use Actions
export fn runCommand() {
  commands = useCommands()
  commands.run()
}
export context Theme: string = "plain"
export fn useName() {
  ctx = useForm()
  ctx.name
}
export fn useForm() {
  value = use Form
  value
}
export fn useTheme() => use Theme
```

```rx
-- module: ./index.rx
export { Actions, useCommands, runCommand, useName as nameOf, useTheme, Form as Field, Theme } from "./control"
```

```rx
-- module: ./consumer.rx
import { nameOf, useTheme } from "./index"
export component Label() {
  name = nameOf()
  theme = useTheme()
  <i>{name}/{theme}</i>
}
```

## Program

```rx
import { Field, Theme } from "./index"
import { Label } from "./consumer"
source title := "item"
component Section() {
  provide Field = { name: "child" }
  provide Theme = "dark"
  <Label />
}
export default component App() {
  provide Field = { name: title }
  <Label /><Section /><Label />
}
```

## Frames

| instant | action | frame |
| --- | --- | --- |
| 0 | mount | `item/plainchild/darkitem/plain` |
| 1 | handler `title := "next"` | `next/plainchild/darknext/plain` |

## Rejected variants

```rx
-- reject: CONTEXT_NOT_FOUND
import { Label } from "./consumer"
export default component App() { <Label /> }
```

```rx
-- reject: CONTEXT_NOT_FOUND
import { nameOf } from "./index"
context Field: { name: string }
export default component App() {
  provide Field = { name: "unrelated" }
  name = nameOf()
  <i>{name}</i>
}
```

```rx
-- reject: CONTEXT_NOT_FOUND
context Form: string
fn read() => use Form
export default component App() {
  name = read()
  <i>{name}</i>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { Actions, useCommands } from "./index"
action run() { log(1) }
export default component App() {
  provide Actions = { run }
  commands = useCommands()
  <i>{str(commands.run())}</i>
}
```

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { Actions, runCommand } from "./index"
action run() { log(1) }
export default component App() {
  provide Actions = { run }
  x = runCommand()
  <i>{str(x)}</i>
}
```
