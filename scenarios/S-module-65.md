# S-module-65 — a component that applies an outlet is an outlet

Rules: MO-11p, R-f-5, RG-7b.

## Modules

```rx
-- module: ./tsr.d.rx
export context router
export pure fn createRootRoute(options: { component?: Component }): any renders(later) methods(addChildren)
export pure fn createRoute(options: { getParentRoute: () => any; path: string; component?: Component }): any renders(later) methods(addChildren) nests(component under getParentRoute)
export pure fn createRouter(options: { routeTree: any }): any instantiates
export component RouterProvider(props: { router: renders any }) provides(router)
export component Outlet(props: {}) uses(router) outlet
```

```rx
-- module: ./people.d.rx
export error NotFound
export pure fn fetchPerson(id: string): Promise<{ name: string }> rejects(NotFound)
```

```rx
-- module: ./frame.rx
import { Outlet } from "./tsr.js"
import { NotFound } from "./people.js"
export context accent: string
export component Frame() {
  provide accent = "blue"
  errored fallback(e: NotFound) { <p>{e.message}</p> } {
    loading fallback { <p>loading…</p> } { <section><Outlet /></section> }
  }
}
export component Bare() {
  <section><Outlet /></section>
}
```

A layout often wraps the router's `<Outlet />` in a component of its own.
That component renders, where it is applied, what nests under the
component that applies it, so it is an outlet too (MO-11p). A local
one is found from its view. An exported one's signature says `outlet`.
What nests renders inside the wrapper's own boundaries and provisions
around its `<Outlet />`. Before, the routes nested under its caller were
placed nowhere, so their failures, contexts and first loads went
unchecked.

## Program

```rx
import { createRootRoute, createRoute, createRouter, RouterProvider, Outlet } from "./tsr.js"
import { fetchPerson, NotFound } from "./people.js"
import { Frame, accent } from "./frame.rx"
component Slot() {
  errored fallback(e: NotFound) { <p>{e.message}</p> } {
    loading fallback { <p>loading…</p> } { <main><Outlet /></main> }
  }
}
component Root() {
  <Slot />
}
component Person() {
  person = await fetchPerson("p")
  <h1>{person.name}</h1>
}
component Team() {
  person = await fetchPerson("lead")
  <h2>{person.name} {use accent}</h2>
}
component Layout() {
  <Frame />
}
rootRoute = createRootRoute({ component: Root })
personRoute = createRoute({ getParentRoute: () => rootRoute, path: "/people", component: Person })
layoutRoute = createRoute({ getParentRoute: () => rootRoute, path: "/team", component: Layout })
teamRoute = createRoute({ getParentRoute: () => layoutRoute, path: "lead", component: Team })
router = createRouter({ routeTree: rootRoute.addChildren([personRoute, layoutRoute.addChildren([teamRoute])]) })
export default component App() {
  <RouterProvider router={router} />
}
```

Accepted. `Person` renders at `Slot`'s outlet, inside `Slot`'s boundaries.
`Team` renders at `Frame`'s, inside its boundaries and under its
`provide accent`.

## Rejected variants

```rx
-- reject: UNHANDLED_FAILURE
import { createRootRoute, createRoute, createRouter, RouterProvider, Outlet } from "./tsr.js"
import { fetchPerson } from "./people.js"
component Slot() {
  <main><Outlet /></main>
}
component Root() {
  <Slot />
}
component Person() {
  person = await fetchPerson("p")
  <h1>{person.name}</h1>
}
rootRoute = createRootRoute({ component: Root })
personRoute = createRoute({ getParentRoute: () => rootRoute, path: "/people", component: Person })
router = createRouter({ routeTree: rootRoute.addChildren([personRoute]) })
export default component App() {
  <RouterProvider router={router} />
}
```

A local wrapper with no boundary: `Person`'s `NotFound` reaches none.
Before, this was accepted.

```rx
-- reject: UNHANDLED_FAILURE
import { createRootRoute, createRoute, createRouter, RouterProvider } from "./tsr.js"
import { fetchPerson } from "./people.js"
import { Bare } from "./frame.rx"
component Root() {
  <Bare />
}
component Person() {
  person = await fetchPerson("p")
  <h1>{person.name}</h1>
}
rootRoute = createRootRoute({ component: Root })
personRoute = createRoute({ getParentRoute: () => rootRoute, path: "/people", component: Person })
router = createRouter({ routeTree: rootRoute.addChildren([personRoute]) })
export default component App() {
  <RouterProvider router={router} />
}
```

The same through an imported wrapper's signature.

```rx
-- reject: CONTEXT_NOT_FOUND
import { createRootRoute, createRoute, createRouter, RouterProvider } from "./tsr.js"
import { NotFound } from "./people.js"
import { Bare, accent } from "./frame.rx"
component Root() {
  <Bare />
}
component Team() {
  <h2>{use accent}</h2>
}
rootRoute = createRootRoute({ component: Root })
teamRoute = createRoute({ getParentRoute: () => rootRoute, path: "/team", component: Team })
router = createRouter({ routeTree: rootRoute.addChildren([teamRoute]) })
export default component App() {
  <RouterProvider router={router} />
}
```

`Bare` provides no `accent`: `Team`, at its outlet, finds none.

```rx
-- reject: UNHANDLED_FAILURE
import { createRootRoute, createRoute, createRouter, RouterProvider, Outlet } from "./tsr.js"
import { fetchPerson, NotFound } from "./people.js"
component Guard() {
  errored fallback(e: NotFound) { <p>{e.message}</p> } { <p>guarded</p> }
}
component Slot() {
  <Guard />
  <main><Outlet /></main>
}
component Root() {
  <Slot />
}
component Person() {
  person = await fetchPerson("p")
  <h1>{person.name}</h1>
}
rootRoute = createRootRoute({ component: Root })
personRoute = createRoute({ getParentRoute: () => rootRoute, path: "/people", component: Person })
router = createRouter({ routeTree: rootRoute.addChildren([personRoute]) })
export default component App() {
  <RouterProvider router={router} />
}
```

A boundary beside the outlet, not around it, is not credited.
