// TypeScript's view of api.js (api.d.rx is RX's): the kept upstream modules' exports keep upstream's own declarations
// (src/upstream/*.d.ts, emitted from the pinned source by build.mjs), and the helpers the RX modules call are typed here.
import type { AnyRouter, AnyRouteMatch } from "@tanstack/router-core";
// upstream's module augmentations of @tanstack/history and @tanstack/router-core travel with the declarations
import "./upstream/history.js";

export declare function contextRouter(warn: boolean): AnyRouter;
export declare function contextRouterUnless(given?: AnyRouter): AnyRouter;
export declare function nearestRouteId(): string | undefined;
export declare function nearestMatch(): AnyRouteMatch | undefined;
export declare function read<T>(store: { get(): T }): T;
export declare function invariantFailed(message: string): never;
export declare function navigate(router: AnyRouter, options: any): Promise<void>;
export declare function navigator(router: AnyRouter, opts?: { from?: string }): (options: any) => Promise<void>;
export declare function useLinkProps(options: unknown): Record<string, any>;

export { createRouter, Router } from "./upstream/router.js";
export { RouteApi, getRouteApi, Route, createRoute, RootRoute, rootRouteWithContext, createRootRoute, createRootRouteWithContext, createRouteMask, NotFoundRoute } from "./upstream/route.js";
export { FileRoute, createFileRoute, FileRouteLoader, LazyRoute, createLazyRoute, createLazyFileRoute } from "./upstream/fileRoute.js";
export { lazyRouteComponent } from "./upstream/lazyRouteComponent.js";
export { useAwaited, Await } from "./upstream/awaited.js";
export { CatchBoundary } from "./upstream/CatchBoundary.js";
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
