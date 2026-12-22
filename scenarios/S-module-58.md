# S-module-58 — native package scope and blocked exports

An installed package imports its own public subpath. A nested installation
of the same name has a different contract. An explicit block must survive a
matching wildcard, a default condition and a project JS declaration.

## Modules

```json
-- module: ./node_modules/@demo/widgets/package.json
{
  "name": "@demo/widgets",
  "exports": {
    ".": { "reactivescript": "./src/index.rx", "types": "./types/index.d.ts" },
    "./*": { "reactivescript": "./src/*.rx", "types": "./types/*.d.ts" },
    "./internal": null,
    "./disabled": { "reactivescript": { "browser": null, "node": null, "default": "./src/read.rx" } },
    "./hidden": { "browser": { "reactivescript": null }, "node": { "reactivescript": null }, "default": { "reactivescript": "./src/read.rx" } }
  }
}
```

```ts
-- module: ./node_modules/@demo/widgets/types/index.d.ts
export { read, save } from "./read"
```

```ts
-- module: ./node_modules/@demo/widgets/types/read.d.ts
export function read(): number
export function save(): void
```

```rx
-- module: ./node_modules/@demo/widgets/src/index.rx
export { save, read } from "@demo/widgets/read"
```

```rx
-- module: ./node_modules/@demo/widgets/src/read.rx
export action save() {}
export fn read() => 1
```

```json
-- module: ./node_modules/@demo/widgets/node_modules/@demo/widgets/package.json
{ "name": "@demo/widgets", "exports": { "./read": { "reactivescript": "./read.rx" } } }
```

```rx
-- module: ./node_modules/@demo/widgets/node_modules/@demo/widgets/read.rx
export fn save() => 0
export action read() {}
```

```rx
-- module: ./rx-types/@demo/widgets/disabled.d.rx
export pure fn read(): number
```

## Program

```rx
import { read, save } from "@demo/widgets"
result = read()
action submit() { save() }
```

## Rejected variants

```rx
-- reject: ACTION_CALLED_IN_OWNED_SCOPE
import { save } from "@demo/widgets"
bad = save()
```

```rx
-- reject: MODULE_NOT_FOUND
import { read } from "@demo/widgets/disabled"
bad = read()
```

```rx
-- reject: MODULE_NOT_FOUND
import { read } from "@demo/widgets/hidden"
bad = read()
```

```rx
-- reject: MODULE_NOT_FOUND
import { read } from "@demo/widgets/internal"
bad = read()
```
