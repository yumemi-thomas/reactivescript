# S-module-52 — a `ref` part is a value: calling it is REF_PART_CALLED

Rules exercised: MO-10b. A result the row reads by its parts gives `.rx` each `ref` part as the value its accessor
answers (`picker.files.length`); the call is made where the part is read. Writing the call as well — `picker.files()`,
the JavaScript habit, and what a row written before the parts were declared (`createFilePicker(): FilePicker`) took —
calls that value. It was caught by the type layer alone (rx-tsc, in a production build), and a development build ran
it to a `TypeError`; it is now the checker's (the review of 25a35680). A JavaScript fn that takes the accessor is given
the library's object whole (MO-10b), so `describe(picker)` stays as it is.

## Modules

```rx
-- module: ./api.d.rx
export fn createPicker(): { files: ref string[]; label: () => string } instantiates
export fn useCount(): ref number instantiates
export fn usePair(): [ref number, (n: number) => void] instantiates
```

## Program

```rx
import { createPicker, useCount, usePair } from "./api"
export default component App() {
  picker = createPicker()
  count = useCount()
  pair = usePair()
  files = picker.files
  <p>{picker.files.length} {files.length} {picker.label()} {count} {pair[0]}</p>
}
```

## Rejected variants

```rx
-- reject: REF_PART_CALLED
import { createPicker } from "./api"
export default component App() {
  picker = createPicker()
  <p>{picker.files().length}</p>
}
```

A name bound to the part is the value too:

```rx
-- reject: REF_PART_CALLED
import { createPicker } from "./api"
export default component App() {
  picker = createPicker()
  files = picker.files
  <p>{files().length}</p>
}
```

```rx
-- reject: REF_PART_CALLED
import { useCount } from "./api"
export default component App() {
  count = useCount()
  <p>{count()}</p>
}
```

```rx
-- reject: REF_PART_CALLED
import { usePair } from "./api"
export default component App() {
  pair = usePair()
  <p>{pair[0]()}</p>
}
```
