// rx-verify's probe for @rx-types/solidjs__router (09 MO-15c): what only an app has. The router a hook reads is made by
// the package's own createRouter, over a memory history, its one route rendering what is run; `createRouter` is the
// provider of `router` (its row says `provides(router)`), so the hooks are run under it, and without it to show they need it.
import { action, memoryHistory } from "@solidjs/router";
const act = action(async () => 1, "probe");
export const probes = {
  createRouter: { around: (children, s, lib) => s.createComponent(lib.createRouter({ routes: [{ path: "*", component: () => children() }], history: memoryHistory() }), {}) },
  useHref: { args: () => [() => "/a"] },
  useLinkState: { args: () => [() => "/a"] },
  useMatch: { args: () => [() => "/a"] },
  useResolvedPath: { args: () => [() => "/a"] },
  useSubmissions: { args: () => [act] },
  useAction: { args: () => [act] },
  useBeforeLeave: { args: () => [() => {}] },
};
// (2026-12-02) nests(children in component): a layout route's component, and a page under it, rendered at "/" — the
// page renders inside the layout, as a program's pages under a layout that wraps them in `errored`/`loading`
export const scene = (lib, h) => () => h.s.createComponent(lib.createRouter({ routes: [{ component: h.component("Layout", p => p.children), children: [{ path: "/", component: h.component("Page") }] }], history: memoryHistory() }), {});
