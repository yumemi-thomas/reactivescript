# S-module-17 — typed search params in a page: route definitions in a module of their own

Rules: MO-8g, MO-11m, MO-5, MO-12b, E-10.

## Modules

```rx
-- module: ./router.d.rx
export context router
export pure fn createRouter(config: { routes: any[] }): Component & { paths: any } provides(router) nests(children in component)
export pure fn defineRoute(route: any): any forwards
export pure fn pathsOf(routes: any[]): any
export pure fn useSearchParams(path?: any): [any, (params: any) => void] uses(router)
```

```rx
-- module: ./schema.d.rx
// a value the module exports: a Standard Schema validator for ?page=
export const pageSearch: any
```

```rx
-- module: ./defs.rx
// the route tree's paths and search schemas, without its pages
import { defineRoute, pathsOf } from "./router.js"
import { pageSearch } from "./schema.js"
export people = defineRoute({ path: "/people", search: pageSearch })
export paths = pathsOf([people])
```

```rx
-- module: ./pages.rx
import { useSearchParams } from "./router.js"
import { paths } from "./defs.rx"
export component People() {
  [search, setSearch] = useSearchParams(paths.people)
  next = search.page + 1
  <p>page {search.page}</p>
  <button onClick={() => { setSearch({ page: `${next}` }) }}>next</button>
}
```

A page types its search params through the router's typed path
(`useSearchParams(paths.people)`), but `paths` comes from the router, and the
module that makes the router imports the pages: a page importing it would be
a cycle (MO-5). The route tree's definitions (paths, search schemas) go in a
module of their own, `defs.rx`, which imports no page; `pathsOf(defs)` builds
the typed path builder from them (`createRouter({ routes }).paths`, typed
`RouterInstance<R>["paths"]` in its `.d.ts`), and the routing module adds the
components to the same definitions. A schema is a value its module exports:
`export const pageSearch: …` (MO-8g). With the router's own `.d.ts`,
`rx-tsc` types `search.page` as the schema's output, a `number`.

## Program

```rx
import { createRouter } from "./router.js"
import { people } from "./defs.rx"
import { People } from "./pages.rx"
Router = createRouter({ routes: [{ ...people, component: People }] })
export default component App() {
  <Router />
}
```

Accepted. The signature proves that the route definitions are fixed.
A setup call may take them directly (E-10).

## Rejected variants

```rx
-- reject: SNAPSHOT_ARGUMENT
import { createRouter } from "./router.js"
import { people } from "./defs.rx"
import { People } from "./pages.rx"
source route := people
Router = createRouter({ routes: [{ ...route, component: People }] })
export default component App() {
  <Router />
}
```

The source can be replaced. Setup would miss a later change to `route` (E-10).

```rx
-- reject: NOT_EXPORTED
import { pageSchema } from "./schema.js"
export default component App() {
  <p>{pageSchema}</p>
}
```

A declared value is the name the declaration gives.

```rx
-- reject: IO_IN_REACTIVE
import { pageSearch } from "./schema.js"
export default component App() {
  source raw := "1"
  parsed = pageSearch(raw)
  <p>{parsed}</p>
}
```

```rx
-- reject: IO_IN_REACTIVE
import { pageSearch } from "./schema.js"
export default component App() {
  source raw := "1"
  check = pageSearch
  parsed = check(raw)
  <p>{parsed}</p>
}
```

A declared value says nothing of what calling it does, so a call of it is a
JS call, io (R-io-4), directly or through another name (found porting
TanStack Query: `QueryClient` is declared a value, and `client =
QueryClient()` compiled). Reading it, or handing it on, is not a call. A
function that writes nothing is declared `pure fn`.

```rx
-- accept
import { pageSearch } from "./schema.js"
export default component App() {
  source raw := "1"
  source parsed := 0
  <button onClick={() => { parsed := pageSearch(raw) }}>{parsed}</button>
}
```
