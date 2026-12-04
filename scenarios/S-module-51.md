# S-module-51 — a declaration file's `import` row is not projected as a function

Rules exercised: MO-14a, TY-4b. A `.d.rx` may hold an `import` row only as a host declaration (MO-14a: the components
its view names). The crate's projection leaves it out of the TypeScript it writes for the file, as it leaves a
context; the reference's projection read it as a function's row and threw (`TypeError … reading 'map'` in `sigOf`),
so the types runner failed on the program instead of checking it. Found by the comparison with
solidjs/reactivescript#98 (its scenario of type imports in a declaration file; that feature is not taken here).
Since 2026-11-29 an import row in a JS module's declaration is refused where it is written (S-module-53): it was read
and dropped, and a row that named what it imported failed far from it.

## Modules

```rx
-- module: ./api.d.rx
export pure fn titleOf(c: { title: string }): string
```

```rx
-- module: ./stray.d.rx
import { Card } from "./cards"
export pure fn titleOf(c: { title: string }): string
```

## Program

```rx
import { titleOf } from "./api"
export default component App() { <p>{titleOf({ title: "ok" })}</p> }
```

## Rejected variants

```rx
-- types: TS2345
import { titleOf } from "./api"
export default component App() { <p>{titleOf(1)}</p> }
```

```rx
-- reject: PARSE
import { titleOf } from "./stray"
export default component App() { <p>{titleOf({ title: "ok" })}</p> }
```
