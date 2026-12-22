# S-module-72 — an equation keeps a declared literal type

Rules: TY-2, R-1.

## Modules

```ts
-- module: ./core.d.ts
export declare const rootId = "__root__";
export type RootId = typeof rootId;
export declare const limit = 3;
```

```rx
-- module: ./core.d.rx
export const rootId: "__root__"
export type RootId
export const limit: 3
```

An equation is a `const` of its value's type (TY-2), and TypeScript gives
a `const` bound to `rootId` the literal `"__root__"`. The projection
wraps the value in the prelude's `eq(v, ok => …)`, which checks for a missing
`await` on a defaulted copy of the inferred type. This lets TypeScript
keep the fresh literal in the equation and widen it normally when the
value initializes a mutable list or record.

## Program

```rx
import { rootId as coreRootId, RootId, limit as coreLimit } from "./core.js"
export rootId = coreRootId
export limit = coreLimit
fn onlyRoot(id: RootId): RootId { id }
checked = onlyRoot(rootId)
three: 3 = limit
named = "page"
exact: "page" = named
record = { name: "page", size: 1 }
wider: { name: string; size: number } = record
source list := peek([named])
source filter := peek({ value: named })
action change() {
  list := ["other"]
  filter := { value: "other" }
}
export default component App() { <p>{checked} {three} {exact} {wider.name}</p> }
```

Accepted: each equation keeps its literal where a literal type is asked
for, and a record's fields are widened as a `const`'s are.

## Rejected variants

```rx
-- types: TS2367
import { rootId as coreRootId } from "./core.js"
rootId = coreRootId
path = "/posts"
same = rootId == path
export default component App() { <p>{same ? "root" : "page"}</p> }
```

The literal is kept, so a comparison with another literal is one
TypeScript says can never hold, as it does upstream.

```rx
-- types: MISSING_AWAIT
fn wrong(load: () => Promise<"__root__">) {
  item = load()
  item
}
```

The callback still enforces R-1: a promise is still refused.
