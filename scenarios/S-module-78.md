# S-module-78 — a route chosen when its table is made: `component: beta ? NewHome : Home`

Rules: MO-11c, MO-11f, MO-11i, MO-11p, R-f-5, RG-7b, E-10.

## Modules

```rx
-- module: ./router.d.rx
export type RouteDefinition = { path?: string; component?: Component | null; children?: RouteDefinition[] }
export context router
export pure fn createRouter(config: { routes: RouteDefinition[] }): Component provides(router) nests(children in component)
```

```rx
-- module: ./tsr.d.rx
export context tree
export pure fn createRootRoute(options: { component?: Component }): any renders(later) methods(addChildren)
export pure fn createRoute(options: { getParentRoute: () => any; path: string; component?: Component | null }): any renders(later) methods(addChildren) nests(component under getParentRoute)
export pure fn createTree(options: { routeTree: any }): any instantiates
export component RouterProvider(props: { router: renders any }) provides(tree)
export component Outlet(props: {}) uses(tree) outlet
```

```rx
-- module: ./flags.d.rx
export const beta: boolean
```

```rx
-- module: ./theme.rx
export context theme: string
export component Swatch() {
  <i>{use theme}</i>
}
```

A route table is made once, and a flag may choose what goes in it. Either
side of `c ? A : B` may be what the factory was given, so both are values
there and both are checked where the router renders them (MO-11c), however
the choice is written: one component, one route, or a whole list.

## Program

```rx
import pure { fetch } from "./prelude"
import { createRouter } from "./router.js"
import { beta } from "./flags.js"
import { theme, Swatch } from "./theme.rx"

component Old(props: { children?: View }) {
  provide theme = "light"
  <main>{props.children}</main>
}
component New(props: { children?: View }) {
  provide theme = "dark"
  <section>{props.children}</section>
}
component Home() { <h1>Home</h1> }
component Feed() {
  text = await fetch("feed")
  <h1>{text}</h1>
}
Router = createRouter({ routes: [
  { path: "/", component: beta ? New : Old, children: [
    { path: "/", component: beta ? Feed : Home },
    { path: "/theme", component: Swatch }
  ] },
  beta ? { path: "/feed", component: Feed } : { path: "/old", component: Home }
] })

export default component App() {
  errored fallback(e) { <p>failed</p> } {
    loading fallback { <p>loading…</p> } { <Router /> }
  }
}
```

Accepted: `Swatch` reads `theme`, which both layouts provide, and the
boundaries above `<Router />` take what `Feed` lets out.

## Rejected variants and controls

```rx
-- accept
import { createRootRoute, createRoute, createTree, RouterProvider, Outlet } from "./tsr.js"
import { beta } from "./flags.js"
import { theme, Swatch } from "./theme.rx"
component Root() { <Outlet /> }
component Old() {
  provide theme = "light"
  <main><Outlet /></main>
}
component New() {
  provide theme = "dark"
  <section><Outlet /></section>
}
root = createRootRoute({ component: Root })
layout = createRoute({ getParentRoute: () => root, path: "/", component: beta ? New : Old })
swatch = createRoute({ getParentRoute: () => layout, path: "theme", component: Swatch })
router = createTree({ routeTree: root.addChildren([layout.addChildren([swatch])]) })
export default component App() {
  <RouterProvider router={router} />
}
```

The same for routes that name their parent (MO-11p): `swatch` is inside
whichever layout there is.

```rx
-- reject: UNHANDLED_FAILURE
import pure { fetch } from "./prelude"
import { createRouter } from "./router.js"
import { beta } from "./flags.js"
component Home() { <h1>Home</h1> }
component Feed() {
  text = await fetch("feed")
  <h1>{text}</h1>
}
Router = createRouter({ routes: beta ? [{ path: "/", component: Feed }] : [{ path: "/", component: Home }] })
export default component App() {
  <Router />
}
```

Only the `beta` table can fail; it may be the one there is.

```rx
-- reject: CONTEXT_NOT_FOUND
import { createRouter } from "./router.js"
import { beta } from "./flags.js"
import { theme, Swatch } from "./theme.rx"
component Old(props: { children?: View }) { <main>{props.children}</main> }
component New(props: { children?: View }) {
  provide theme = "dark"
  <section>{props.children}</section>
}
Router = createRouter({ routes: [{ path: "/", component: beta ? New : Old, children: [{ path: "/", component: Swatch }] }] })
export default component App() {
  <Router />
}
```

`Old` provides no `theme`.

```rx
-- reject: CONTEXT_NOT_FOUND
import { createRouter } from "./router.js"
import { beta } from "./flags.js"
import { theme, Swatch } from "./theme.rx"
component Themed(props: { children?: View }) {
  provide theme = "dark"
  <section>{props.children}</section>
}
Router = createRouter({ routes: [{ path: "/", component: beta ? Themed : null, children: [{ path: "/", component: Swatch }] }] })
export default component App() {
  <Router />
}
```

With no layout, the nested routes stand where it would have.

```rx
-- reject: CONTEXT_NOT_FOUND
import { createRootRoute, createRoute, createTree, RouterProvider, Outlet } from "./tsr.js"
import { beta } from "./flags.js"
import { theme, Swatch } from "./theme.rx"
component Root() { <Outlet /> }
component Themed() {
  provide theme = "dark"
  <section><Outlet /></section>
}
root = createRootRoute({ component: Root })
layout = createRoute({ getParentRoute: () => root, path: "/", component: beta ? Themed : null })
swatch = createRoute({ getParentRoute: () => layout, path: "theme", component: Swatch })
router = createTree({ routeTree: root.addChildren([layout.addChildren([swatch])]) })
export default component App() {
  <RouterProvider router={router} />
}
```

```rx
-- reject: SNAPSHOT_ARGUMENT
import { createRouter } from "./router.js"
component Home() { <h1>Home</h1> }
component Feed() { <h1>Feed</h1> }
export default component App() {
  source beta := false
  Router = createRouter({ routes: [{ path: "/", component: beta ? Feed : Home }] })
  <button onClick={() => { beta := true }}>try it</button>
  <Router />
}
```

The table is made once, so a choice that changes later would not be
followed (E-10). Write the choice in a component of its own,
`{if beta { <Feed /> } else { <Home /> }}`, and give the route that one.
