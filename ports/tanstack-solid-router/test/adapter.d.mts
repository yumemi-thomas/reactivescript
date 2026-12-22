// Types of the test-only adapter (adapter.mjs). Every value keeps the type the built package declares
// (dist/index.d.ts, dist/ssr/*.d.ts): upstream's own declarations where the package gives on its kept modules, the RX
// modules' projections where it ports them (which state upstream's signatures as overloads, OV-1). The hooks below
// are re-stated with the one change the module ABI makes: an instantiating RX fn's call answers an accessor of its
// result. The `Same` checks fail this file if a re-stated signature drifts from the port's declared projection, so no
// type here is the adapter's own invention.
import type { Accessor } from "solid-js";
import type { AnyRouter, RegisteredRouter, ThrowConstraint, ThrowOrOptional, UseParamsResult, UseSearchResult, UseLoaderDataResult, UseLoaderDepsResult, UseRouteContextOptions, UseRouteContextResult } from "@tanstack/router-core";
import type { UseRouterStateOptions, UseRouterStateResult } from "../src/upstream/useRouterState.js";
import type { UseMatchOptions, UseMatchResult } from "../src/upstream/useMatch.js";
import type { UseParamsOptions } from "../src/upstream/useParams.js";
import type { UseSearchOptions } from "../src/upstream/useSearch.js";
import type { UseLoaderDataOptions } from "../src/upstream/useLoaderData.js";
import type { UseLoaderDepsOptions } from "../src/upstream/useLoaderDeps.js";
import type { UseLocationBaseOptions, UseLocationResult } from "../src/upstream/useLocation.js";
import type { UseMatchesBaseOptions, UseMatchesResult } from "../src/upstream/Matches.js";
import type * as port from "../dist/index.js";

export * from "../dist/index.js";
export * from "../dist/ssr/server.js";
export * from "../dist/ssr/client.js";
// a type a suite imports from one kept module (../src/link), which upstream's index does not export
export type { LinkComponentRoute } from "../dist/upstream/link.js";

// The port's signatures, as its projection declares them (dist/hooks.d.ts, dist/components.d.ts)
type UseRouterState = <TRouter extends AnyRouter = RegisteredRouter, TSelected = unknown>(opts?: UseRouterStateOptions<TRouter, TSelected>) => UseRouterStateResult<TRouter, TSelected>;
type UseMatch = <TRouter extends AnyRouter = RegisteredRouter, const TFrom extends string | undefined = undefined, TStrict extends boolean = true, TThrow extends boolean = true, TSelected = unknown>(opts: UseMatchOptions<TRouter, TFrom, TStrict, ThrowConstraint<TStrict, TThrow>, TSelected>) => ThrowOrOptional<UseMatchResult<TRouter, TFrom, TStrict, TSelected>, TThrow>;
type UseParams = <TRouter extends AnyRouter = RegisteredRouter, const TFrom extends string | undefined = undefined, TStrict extends boolean = true, TThrow extends boolean = true, TSelected = unknown>(opts: UseParamsOptions<TRouter, TFrom, TStrict, ThrowConstraint<TStrict, TThrow>, TSelected>) => ThrowOrOptional<UseParamsResult<TRouter, TFrom, TStrict, TSelected>, TThrow>;
type UseSearch = <TRouter extends AnyRouter = RegisteredRouter, const TFrom extends string | undefined = undefined, TStrict extends boolean = true, TThrow extends boolean = true, TSelected = unknown>(opts: UseSearchOptions<TRouter, TFrom, TStrict, ThrowConstraint<TStrict, TThrow>, TSelected>) => ThrowOrOptional<UseSearchResult<TRouter, TFrom, TStrict, TSelected>, TThrow>;
type UseLoaderData = <TRouter extends AnyRouter = RegisteredRouter, const TFrom extends string | undefined = undefined, TStrict extends boolean = true, TSelected = unknown>(opts: UseLoaderDataOptions<TRouter, TFrom, TStrict, TSelected>) => UseLoaderDataResult<TRouter, TFrom, TStrict, TSelected>;
type UseLoaderDeps = <TRouter extends AnyRouter = RegisteredRouter, const TFrom extends string | undefined = undefined, TSelected = unknown>(opts: UseLoaderDepsOptions<TRouter, TFrom, TSelected>) => UseLoaderDepsResult<TRouter, TFrom, TSelected>;
type UseRouteContext = <TRouter extends AnyRouter = RegisteredRouter, const TFrom extends string | undefined = undefined, TStrict extends boolean = true, TSelected = unknown>(opts: UseRouteContextOptions<TRouter, TFrom, TStrict, TSelected>) => UseRouteContextResult<TRouter, TFrom, TStrict, TSelected>;
type UseLocation = <TRouter extends AnyRouter = RegisteredRouter, TSelected = unknown>(opts?: UseLocationBaseOptions<TRouter, TSelected>) => UseLocationResult<TRouter, TSelected>;
type UseMatches = <TRouter extends AnyRouter = RegisteredRouter, TSelected = unknown>(opts?: UseMatchesBaseOptions<TRouter, TSelected>) => UseMatchesResult<TRouter, TSelected>;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
export type __AdapterMatchesPort = [
  Assert<Same<typeof port.useRouterState, UseRouterState>>,
  Assert<Same<typeof port.useMatch, UseMatch>>,
  Assert<Same<typeof port.useParams, UseParams>>,
  Assert<Same<typeof port.useSearch, UseSearch>>,
  Assert<Same<typeof port.useLoaderData, UseLoaderData>>,
  Assert<Same<typeof port.useLoaderDeps, UseLoaderDeps>>,
  Assert<Same<typeof port.useRouteContext, UseRouteContext>>,
  Assert<Same<typeof port.useLocation, UseLocation>>,
  Assert<Same<typeof port.useMatches, UseMatches>>,
  Assert<Same<typeof port.useParentMatches, UseMatches>>,
  Assert<Same<typeof port.useChildMatches, UseMatches>>,
  Assert<Same<typeof port.useCanGoBack, () => boolean>>,
  Assert<Same<typeof port.useHydrated, () => boolean>>,
];

// ... and as JavaScript calls them through the module ABI: the result's accessor
export declare function useRouterState<TRouter extends AnyRouter = RegisteredRouter, TSelected = unknown>(opts?: UseRouterStateOptions<TRouter, TSelected>): Accessor<UseRouterStateResult<TRouter, TSelected>>;
export declare function useMatch<TRouter extends AnyRouter = RegisteredRouter, const TFrom extends string | undefined = undefined, TStrict extends boolean = true, TThrow extends boolean = true, TSelected = unknown>(opts: UseMatchOptions<TRouter, TFrom, TStrict, ThrowConstraint<TStrict, TThrow>, TSelected>): Accessor<ThrowOrOptional<UseMatchResult<TRouter, TFrom, TStrict, TSelected>, TThrow>>;
export declare function useParams<TRouter extends AnyRouter = RegisteredRouter, const TFrom extends string | undefined = undefined, TStrict extends boolean = true, TThrow extends boolean = true, TSelected = unknown>(opts: UseParamsOptions<TRouter, TFrom, TStrict, ThrowConstraint<TStrict, TThrow>, TSelected>): Accessor<ThrowOrOptional<UseParamsResult<TRouter, TFrom, TStrict, TSelected>, TThrow>>;
export declare function useSearch<TRouter extends AnyRouter = RegisteredRouter, const TFrom extends string | undefined = undefined, TStrict extends boolean = true, TThrow extends boolean = true, TSelected = unknown>(opts: UseSearchOptions<TRouter, TFrom, TStrict, ThrowConstraint<TStrict, TThrow>, TSelected>): Accessor<ThrowOrOptional<UseSearchResult<TRouter, TFrom, TStrict, TSelected>, TThrow>>;
export declare function useLoaderData<TRouter extends AnyRouter = RegisteredRouter, const TFrom extends string | undefined = undefined, TStrict extends boolean = true, TSelected = unknown>(opts: UseLoaderDataOptions<TRouter, TFrom, TStrict, TSelected>): Accessor<UseLoaderDataResult<TRouter, TFrom, TStrict, TSelected>>;
export declare function useLoaderDeps<TRouter extends AnyRouter = RegisteredRouter, const TFrom extends string | undefined = undefined, TSelected = unknown>(opts: UseLoaderDepsOptions<TRouter, TFrom, TSelected>): Accessor<UseLoaderDepsResult<TRouter, TFrom, TSelected>>;
export declare function useRouteContext<TRouter extends AnyRouter = RegisteredRouter, const TFrom extends string | undefined = undefined, TStrict extends boolean = true, TSelected = unknown>(opts: UseRouteContextOptions<TRouter, TFrom, TStrict, TSelected>): Accessor<UseRouteContextResult<TRouter, TFrom, TStrict, TSelected>>;
export declare function useLocation<TRouter extends AnyRouter = RegisteredRouter, TSelected = unknown>(opts?: UseLocationBaseOptions<TRouter, TSelected>): Accessor<UseLocationResult<TRouter, TSelected>>;
export declare function useMatches<TRouter extends AnyRouter = RegisteredRouter, TSelected = unknown>(opts?: UseMatchesBaseOptions<TRouter, TSelected>): Accessor<UseMatchesResult<TRouter, TSelected>>;
export declare function useParentMatches<TRouter extends AnyRouter = RegisteredRouter, TSelected = unknown>(opts?: UseMatchesBaseOptions<TRouter, TSelected>): Accessor<UseMatchesResult<TRouter, TSelected>>;
export declare function useChildMatches<TRouter extends AnyRouter = RegisteredRouter, TSelected = unknown>(opts?: UseMatchesBaseOptions<TRouter, TSelected>): Accessor<UseMatchesResult<TRouter, TSelected>>;
export declare function useCanGoBack(): Accessor<boolean>;
export declare function useHydrated(): Accessor<boolean>;
