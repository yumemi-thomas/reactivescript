// What the RX modules take from JavaScript (api.d.rx): the router's Solid contexts and stores, and the kept upstream
// modules' exports (src/upstream/, see build.mjs), which index.rx gives on under their upstream names.
import { merge, runWithOwner, sharedConfig, useContext } from "solid-js";
import { setSnapshotCapture } from "@solidjs/signals";
import { routerContext } from "./upstream/routerContext.js";
import { nearestMatchContext } from "./upstream/matchContext.js";

// the router from its Solid context; a development build warns where none is provided and `warn` is set
export function contextRouter(warn) {
  const value = useContext(routerContext);
  if (process.env.NODE_ENV !== "production" && warn && !value) {
    console.warn("Warning: useRouter must be used inside a <RouterProvider> component!");
  }
  return value;
}
// useRouterState's context read: warned only where no router is given (upstream's `warn: opts?.router === undefined`)
export const contextRouterUnless = given => contextRouter(given === undefined);
export const nearestRouteId = () => useContext(nearestMatchContext)[0]();
export const nearestMatch = () => useContext(nearestMatchContext)[1]();
export const read = store => store.get();
// A navigation's promise settles when its new matches commit (upstream's Transitioner resolves it from an effect), so
// it carries the commit-settled mark: an RX action that awaits it commits the writes it holds there (spec/06 AC-1m),
// instead of holding them while the navigation, joined to its transition by a reader they mount, waits for it (R-h).
const settlesAtCommit = p => { if (p && typeof p.then === "function") p[Symbol.for("rx.settlesAtCommit")] = true; return p; };
// router.navigate(): a navigation is a write the router makes, so its declaration says so (api.d.rx: `fn`, not `pure`)
export const navigate = (router, options) => settlesAtCommit(router.navigate(options));
// useNavigate's function (useNavigate.tsx): navigates from `opts.from` when the options name no `from`
export const navigator = (router, opts) => options => settlesAtCommit(router.navigate({ ...options, from: options.from ?? opts?.from }));
// router-core's `invariant()`, with upstream's development message
export function invariantFailed(message) {
  if (process.env.NODE_ENV !== "production") throw new Error(`Invariant failed: ${message}`);
  throw new Error("Invariant failed");
}

export { Router } from "./upstream/router.js";
// upstream's createRouter, made as upstream's callers make it: before the render (upstream's recipe calls it before
// hydrate()). An RX app binds the router in a module or component, so the port makes it outside:
// - with no owner: its constructor writes its own new stores, which Solid refuses in any owned scope;
// - when the app hydrates, with Solid's snapshot capture off (R-f). The app's module state is the mount's, made in
//   hydrate()'s root pass, where a signal made takes its first value as the snapshot that pass's readers are served and
//   a write is held from them until the pass ends. The constructor primes the stores from Solid's hydration registry:
//   the server's state, which the server-rendered nodes show. Held, the Transitioner (an onSettled in that pass) read
//   no resolved location and loaded every match once more. Solid applies a hydrated store's transferred value the same
//   way (capture off, store-hydration.ts). A write after the constructor is a client write, held as any other.
import { createRouter as upstreamCreateRouter } from "./upstream/router.js";
export const createRouter = options => runWithOwner(null, () => {
  if (!sharedConfig.hydrating) return upstreamCreateRouter(options);
  setSnapshotCapture(false);
  try { return upstreamCreateRouter(options); }
  finally { setSnapshotCapture(true); }
});
export { RouteApi, getRouteApi, Route, createRoute, RootRoute, rootRouteWithContext, createRootRoute, createRootRouteWithContext, createRouteMask, NotFoundRoute } from "./upstream/route.js";
export { FileRoute, createFileRoute, FileRouteLoader, LazyRoute, createLazyRoute, createLazyFileRoute } from "./upstream/fileRoute.js";
export { lazyRouteComponent } from "./upstream/lazyRouteComponent.js";
export { useAwaited, Await } from "./upstream/awaited.js";
export { CatchBoundary } from "./upstream/CatchBoundary.js";
import { useLinkProps as linkProps } from "./upstream/link.js";
// RX passes a `ref` parameter as an accessor (E-9b); upstream's hook reads its options' fields where it tracks them,
// so it is given the accessor's fields as a props object (Solid's merge over a function source), not a read of it.
export const useLinkProps = options => linkProps(typeof options === "function" ? merge(options) : options);
export { createLink, linkOptions } from "./upstream/link.js";
export { Matches, useMatchRoute, MatchRoute } from "./upstream/Matches.js";
export { Match, Outlet } from "./upstream/Match.js";
export { RouterProvider, RouterContextProvider } from "./upstream/RouterProvider.js";
export { RouterServer } from "./upstream/ssr/RouterServer.js";
export { RouterClient } from "./upstream/ssr/RouterClient.js";
export { useElementScrollRestoration, ScrollRestoration } from "./upstream/ScrollRestoration.js";
export { useBlocker, Block } from "./upstream/useBlocker.js";
export { CatchNotFound } from "./upstream/not-found.js";
export { HeadContent } from "./upstream/HeadContent.js";
export { useTags } from "./upstream/headContentUtils.js";
export { Scripts } from "./upstream/Scripts.js";
