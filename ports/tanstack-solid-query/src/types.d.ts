// Type declarations of @tanstack/solid-query 6.0.0-rc.6, ported from
// packages/solid-query/src/{types,QueryClient,queryOptions,infiniteQueryOptions,
// useQueries,useMutationState}.ts at TanStack/query@8bd6698 (MIT, see NOTICE).
// Type-only: nothing here runs. Hook signatures are declared by the RX modules
// (query.rx, mutation.rx, queries.rx, aggregates.rx); option helpers in options.d.ts.
import type {
  DefaultError, DefaultOptions as CoreDefaultOptions, DefinedInfiniteQueryObserverResult, DefinedQueryObserverResult,
  InfiniteData, InfiniteQueryObserverOptions as QueryCoreInfiniteQueryObserverOptions, InfiniteQueryObserverResult,
  InitialDataFunction, Mutation, MutationFilters, MutationObserverOptions, MutationObserverResult, MutationState,
  NonUndefinedGuard, OmitKeyof, Override, QueriesPlaceholderDataFunction, QueryClientConfig as QueryCoreClientConfig,
  QueryFunction, QueryKey, QueryKeyWithDataTag, QueryObserverOptions as QueryCoreObserverOptions, QueryObserverResult,
  ThrowOnError,
} from "@tanstack/query-core";
import type { Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";
import type { QueryClient } from "./client.js";

// A generated host draft omits constructors. These imports need only the class types.
export type { FocusManager, Mutation, OnlineManager, TimeoutManager } from "@tanstack/query-core";

// ---- types.ts



/**
 * The options accepted by `useQuery`. Extends {@link QueryObserverOptions} from `@tanstack/query-core` with
 * the `solid-query`-specific `deferStream` and `reconcile` options.
 * @template TQueryFnData - The type your `queryFn` resolves to.
 * @template TError - The type of errors your `queryFn` may throw.
 * @template TData - The type `data` ends up as after `select` runs. Defaults to `TQueryFnData` when no
 * `select` is used.
 * @template TQueryData - The type of the data actually held in the query cache — the input to `select` and
 * `placeholderData`. Defaults to, and is usually the same as, `TQueryFnData`.
 * @template TQueryKey - The type of your `queryKey`.
 */
export interface UseBaseQueryOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
> extends OmitKeyof<
  QueryObserverOptions<TQueryFnData, TError, TData, TQueryData, TQueryKey>,
  'suspense'
> {
  /**
   * Defer the SSR stream flush until this query resolves on the server,
   * instead of letting the surrounding `<Loading>` boundary render its
   * fallback into the HTML. Passed through to Solid's own per-computation
   * `deferStream` option; server-only, ignored on the client.
   */
  deferStream?: boolean
  /**
   * Reconciliation key for the data store. `data` is served as a Solid
   * store projection: every landing (refetch, invalidation, placeholder
   * upgrade) reconciles into the existing proxy graph instead of replacing
   * it, so deep reads are fine-grained and item identity survives across
   * fetches. This sets the identity key for that reconciliation — a
   * property name, a key-extraction function, or `null` to merge
   * positionally. Defaults to `'id'`. Read once at creation.
   */
  reconcile?: string | ((item: NonNullable<any>) => any) | null
}

/**
 * The options accepted by `useQuery` and `queryOptions`.
 * @template TQueryFnData - The type your `queryFn` resolves to.
 * @template TError - The type of errors your `queryFn` may throw.
 * @template TData - The type `data` ends up as after `select` runs. Defaults to `TQueryFnData` when no
 * `select` is used.
 * @template TQueryKey - The type of your `queryKey`.
 */
export interface QueryOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
> extends UseBaseQueryOptions<
  TQueryFnData,
  TError,
  TData,
  TQueryFnData,
  TQueryKey
> {}

/**
 * The accessor `useQuery` expects as its first argument — Solid re-evaluates it reactively, so `queryKey` and
 * other options can depend on signals.
 * @template TQueryFnData - The type your `queryFn` resolves to.
 * @template TError - The type of errors your `queryFn` may throw.
 * @template TData - The type `data` ends up as after `select` runs. Defaults to `TQueryFnData` when no
 * `select` is used.
 * @template TQueryKey - The type of your `queryKey`.
 */
export type UseQueryOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
> = Accessor<QueryOptions<TQueryFnData, TError, TData, TQueryKey>>

/* --- Create Query and Create Base Query  Types --- */

/**
 * `data` is non-optional: it is a suspending async read. It never returns
 * `undefined` — a read either suspends into the nearest `<Loading>`
 * boundary (first fetch in flight, disabled, restoring), returns a value
 * (committed, placeholder, initial), or throws (`<Errored>` /
 * `throwOnError`). The v5 `TData | undefined` face existed because reads
 * could observe the pre-fetch gap; here that gap is suspension.
 */
export type UseBaseQueryResult<
  TData = unknown,
  TError = DefaultError,
> = Override<
  OmitKeyof<QueryObserverResult<TData, TError>, 'isInitialLoading'>,
  { data: TData }
>

/**
 * The object `useQuery` returns. Same as {@link UseBaseQueryResult}.
 * @template TData - The type `data` ends up as, after `select` runs (if set).
 * @template TError - The type of errors this query may hold.
 */
export type UseQueryResult<
  TData = unknown,
  TError = DefaultError,
> = UseBaseQueryResult<TData, TError>

/**
 * Distributes an `isInitialLoading` omit over result unions so status
 * discriminants survive (a plain Omit over a union collapses it).
 */
type OmitIsInitialLoading<T> = T extends unknown
  ? OmitKeyof<T, 'isInitialLoading' & keyof T>
  : never

/**
 * The object `useQuery` returns when `initialData` guarantees `data` is never `undefined` (unless a
 * `select` changes `TData` to include `undefined`).
 * @template TData - The type `data` ends up as, after `select` runs (if set).
 * @template TError - The type of errors this query may hold.
 */
export type DefinedUseBaseQueryResult<
  TData = unknown,
  TError = DefaultError,
> = OmitIsInitialLoading<DefinedQueryObserverResult<TData, TError>>

/**
 * The object `useQuery` returns when `initialData` guarantees `data` is never `undefined` (unless a
 * `select` changes `TData` to include `undefined`).
 * @template TData - The type `data` ends up as, after `select` runs (if set).
 * @template TError - The type of errors this query may hold.
 */
export type DefinedUseQueryResult<
  TData = unknown,
  TError = DefaultError,
> = DefinedUseBaseQueryResult<TData, TError>

/* --- Create Infinite Queries Types --- */
/**
 * The options accepted by `useInfiniteQuery`.
 * @template TQueryFnData - The type of a single page, as your `queryFn` resolves it.
 * @template TError - The type of errors your `queryFn` may throw.
 * @template TData - The type `data` ends up as after `select` runs.
 * @template TQueryKey - The type of your `queryKey`.
 * @template TPageParam - The type of the parameter passed to `queryFn` to fetch a given page.
 */
export interface InfiniteQueryOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
> extends OmitKeyof<
  InfiniteQueryObserverOptions<
    TQueryFnData,
    TError,
    TData,
    TQueryKey,
    TPageParam
  >,
  'queryKey' | 'suspense'
> {
  /**
   * The query key to use for this query. Required here, unlike on the options this type extends.
   *
   * The query key will be hashed into a stable hash. See [Query Keys](https://tanstack.com/query/latest/docs/framework/solid/guides/query-keys)
   * for more information.
   *
   * The query will automatically update when this key changes (as long as `enabled` is not set to `false`).
   */
  queryKey: TQueryKey
  /**
   * Defer the SSR stream flush until this query resolves on the server —
   * see {@link UseBaseQueryOptions.deferStream}.
   */
  deferStream?: boolean
  /**
   * Reconciliation key for the data store — see
   * {@link UseBaseQueryOptions.reconcile}. For infinite queries this keys
   * items within pages; pages themselves merge positionally.
   */
  reconcile?: string | ((item: NonNullable<any>) => any) | null
}

/**
 * The accessor `useInfiniteQuery` expects as its first argument — Solid re-evaluates it reactively, so
 * `queryKey` and other options can depend on signals.
 * @template TQueryFnData - The type of a single page, as your `queryFn` resolves it.
 * @template TError - The type of errors your `queryFn` may throw.
 * @template TData - The type `data` ends up as after `select` runs.
 * @template TQueryKey - The type of your `queryKey`.
 * @template TPageParam - The type of the parameter passed to `queryFn` to fetch a given page.
 */
export type UseInfiniteQueryOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
> = Accessor<
  InfiniteQueryOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam>
>

/** Non-optional `data` for the same reason as {@link UseBaseQueryResult}. */
export type UseInfiniteQueryResult<
  TData = unknown,
  TError = DefaultError,
> = Override<
  OmitKeyof<InfiniteQueryObserverResult<TData, TError>, 'isInitialLoading'>,
  { data: TData }
>

/**
 * The object `useInfiniteQuery` returns when `initialData` guarantees `data` is never `undefined` (unless a
 * `select` changes `TData` to include `undefined`).
 * @template TData - The type `data` ends up as, after `select` runs (if set).
 * @template TError - The type of errors this query may hold.
 */
export type DefinedUseInfiniteQueryResult<
  TData = unknown,
  TError = DefaultError,
> = OmitIsInitialLoading<DefinedInfiniteQueryObserverResult<TData, TError>>

/* --- Create Mutation Types --- */
/**
 * The options accepted by `useMutation` and `mutationOptions`.
 * @template TData - The type your `mutationFn` resolves to.
 * @template TError - The type of errors your `mutationFn` may throw.
 * @template TVariables - The type of the variables your `mutationFn` accepts.
 * @template TOnMutateResult - The type returned by `onMutate`, passed on to `onSuccess`/`onError`/`onSettled`.
 */
export interface MutationOptions<
  TData = unknown,
  TError = DefaultError,
  TVariables = void,
  TOnMutateResult = unknown,
> extends OmitKeyof<
  MutationObserverOptions<TData, TError, TVariables, TOnMutateResult>,
  '_defaulted'
> {}

/**
 * The accessor `useMutation` expects as its first argument — Solid re-evaluates it reactively, so callbacks
 * and other options can depend on signals.
 * @template TData - The type your `mutationFn` resolves to.
 * @template TError - The type of errors your `mutationFn` may throw.
 * @template TVariables - The type of the variables your `mutationFn` accepts.
 * @template TOnMutateResult - The type returned by `onMutate`, passed on to `onSuccess`/`onError`/`onSettled`.
 */
export type UseMutationOptions<
  TData = unknown,
  TError = DefaultError,
  TVariables = void,
  TOnMutateResult = unknown,
> = Accessor<MutationOptions<TData, TError, TVariables, TOnMutateResult>>

/**
 * One `mutate`, returning a safe-to-ignore promise: errors are also routed
 * into reactive state, and ignoring the promise never surfaces an
 * unhandled rejection. Call-site callbacks are gone — settle logic that
 * used to live in `mutate(vars, { onSuccess })` is linear code after
 * `await mutate(vars)` or a config-level callback.
 */
export type UseMutateFunction<
  TData = unknown,
  // oxlint-disable-next-line tanstack-query/type-parameter-naming
  _TError = DefaultError,
  TVariables = void,
  // oxlint-disable-next-line tanstack-query/type-parameter-naming
  _TOnMutateResult = unknown,
> = (
  ...args: undefined extends TVariables
    ? [variables?: TVariables]
    : [variables: TVariables]
) => Promise<TData>

/**
 * The result of `useMutation`. Same as {@link MutationObserverResult} from `@tanstack/query-core`, with
 * `mutate` replaced by the promise-returning {@link UseMutateFunction}.
 * @template TData - The type your `mutationFn` resolves to.
 * @template TError - The type of errors your `mutationFn` may throw.
 * @template TVariables - The type of the variable passed to `mutate`.
 * @template TOnMutateResult - The type returned by `onMutate`, passed to `onSuccess`/`onError`/`onSettled` as
 * their `onMutateResult` parameter — useful for optimistic-update rollback data.
 */
export type UseBaseMutationResult<
  TData = unknown,
  TError = DefaultError,
  TVariables = unknown,
  TOnMutateResult = unknown,
> = Override<
  OmitKeyof<
    MutationObserverResult<TData, TError, TVariables, TOnMutateResult>,
    'context'
  >,
  { mutate: UseMutateFunction<TData, TError, TVariables, TOnMutateResult> }
>

/**
 * The result of `useMutation`. Same as {@link UseBaseMutationResult}.
 * @template TData - The type your `mutationFn` resolves to.
 * @template TError - The type of errors your `mutationFn` may throw.
 * @template TVariables - The type of the variable passed to `mutate`.
 * @template TOnMutateResult - The type returned by `onMutate`, passed to `onSuccess`/`onError`/`onSettled` as
 * their `onMutateResult` parameter — useful for optimistic-update rollback data.
 */
export type UseMutationResult<
  TData = unknown,
  TError = DefaultError,
  TVariables = unknown,
  TOnMutateResult = unknown,
> = UseBaseMutationResult<TData, TError, TVariables, TOnMutateResult>


// ---- QueryClient.ts

/**
 * Core observer options pass through unchanged. The old adapter omitted
 * `structuralSharing` and replaced it with a store-level `reconcile`
 * option; with reads derived directly from cache state, core's
 * cache-level structural sharing is exactly what keeps the data memo
 * referentially stable, so it is exposed again and `reconcile` is gone.
 */
export type QueryObserverOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = never,
> = QueryCoreObserverOptions<
  TQueryFnData,
  TError,
  TData,
  TQueryData,
  TQueryKey,
  TPageParam
>

/**
 * The core `InfiniteQueryObserverOptions`, passed through unchanged.
 * @template TQueryFnData - The type of a single page, as your `queryFn` resolves it.
 * @template TError - The type of errors your `queryFn` may throw.
 * @template TData - The type `data` ends up as after `select` runs.
 * @template TQueryKey - The type of your `queryKey`.
 * @template TPageParam - The type of the parameter passed to `queryFn` to fetch a given page.
 */
export type InfiniteQueryObserverOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
> = QueryCoreInfiniteQueryObserverOptions<
  TQueryFnData,
  TError,
  TData,
  TQueryKey,
  TPageParam
>

/**
 * The default options a `QueryClient` applies to every query and mutation.
 * @template TError - The default type of errors thrown by queries and mutations using this `QueryClient`.
 */
export interface DefaultOptions<
  TError = DefaultError,
> extends CoreDefaultOptions<TError> {
  /**
   * Default options applied to every query, unless overridden per-query.
   */
  queries?: OmitKeyof<QueryObserverOptions<unknown, TError>, 'queryKey'>
}

/**
 * The config accepted by `new QueryClient(config)`, with Solid's {@link DefaultOptions}.
 */
export interface QueryClientConfig extends QueryCoreClientConfig {
  /**
   * The default options of the queries and mutations of this `QueryClient`.
   */
  defaultOptions?: DefaultOptions
}

/**
 * The core `@tanstack/query-core` `QueryClient`, typed with Solid's {@link QueryClientConfig}.
 */


// ---- queryOptions.ts

/**
 * The options accepted by the `queryOptions` overload selected when `initialData` is omitted, may be
 * `undefined`, or is a function that may return `undefined` — `data` may be `undefined` while the query is
 * `pending`. `queryOptions` itself accepts and returns a plain object (its parameter type is
 * `ReturnType<UndefinedInitialDataOptions<...>>`, i.e. this `Accessor` called); Solid's reactivity applies
 * where the result is consumed instead, e.g. `useQuery(() => options)`.
 * @template TQueryFnData - The type your `queryFn` resolves to.
 * @template TError - The type of errors your `queryFn` may throw.
 * @template TData - The type `data` ends up as after `select` runs.
 * @template TQueryKey - The type of your `queryKey`.
 */
export type UndefinedInitialDataOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
> = Accessor<
  QueryOptions<TQueryFnData, TError, TData, TQueryKey> & {
    initialData?:
      | undefined
      | InitialDataFunction<NonUndefinedGuard<TQueryFnData>>
      | NonUndefinedGuard<TQueryFnData>
  }
>

/**
 * The options accepted by the `queryOptions` overload selected when `initialData` is known to be defined —
 * `data` is never `undefined` (unless a `select` changes `TData` to include `undefined`).
 * @template TQueryFnData - The type your `queryFn` resolves to.
 * @template TError - The type of errors your `queryFn` may throw.
 * @template TData - The type `data` ends up as after `select` runs.
 * @template TQueryKey - The type of your `queryKey`.
 */
export type DefinedInitialDataOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
> = Accessor<
  QueryOptions<TQueryFnData, TError, TData, TQueryKey> & {
    initialData:
      | NonUndefinedGuard<TQueryFnData>
      | (() => NonUndefinedGuard<TQueryFnData>)
  }
>







// ---- infiniteQueryOptions.ts

/**
 * The options accepted by the `infiniteQueryOptions` overload selected when `initialData` is omitted, may be
 * `undefined`, or is a function that may return `undefined` — `data` may be `undefined` while the query is
 * `pending`. `infiniteQueryOptions` itself accepts and returns a plain object (its parameter type is
 * `ReturnType<UndefinedInitialDataInfiniteOptions<...>>`, i.e. this `Accessor` called); Solid's reactivity
 * applies where the result is consumed instead, e.g. `useInfiniteQuery(() => options)`.
 * @template TQueryFnData - The type of a single page, as your `queryFn` resolves it.
 * @template TError - The type of errors your `queryFn` may throw.
 * @template TData - The type `data` ends up as after `select` runs — defaults to `InfiniteData<TQueryFnData>`,
 * the shape of all fetched pages plus their page params.
 * @template TQueryKey - The type of your `queryKey`.
 * @template TPageParam - The type of the parameter passed to `queryFn` to fetch a given page.
 */
export type UndefinedInitialDataInfiniteOptions<
  TQueryFnData,
  TError = DefaultError,
  TData = InfiniteData<TQueryFnData>,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
> = Accessor<
  InfiniteQueryOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam> & {
    initialData?:
      | undefined
      | NonUndefinedGuard<InfiniteData<TQueryFnData, TPageParam>>
      | InitialDataFunction<
          NonUndefinedGuard<InfiniteData<TQueryFnData, TPageParam>>
        >
  }
>

/**
 * The options accepted by the `infiniteQueryOptions` overload selected when `initialData` is known to be
 * defined — `data` is never `undefined` (unless a `select` changes `TData` to include `undefined`).
 * @template TQueryFnData - The type of a single page, as your `queryFn` resolves it.
 * @template TError - The type of errors your `queryFn` may throw.
 * @template TData - The type `data` ends up as after `select` runs — defaults to `InfiniteData<TQueryFnData>`,
 * the shape of all fetched pages plus their page params.
 * @template TQueryKey - The type of your `queryKey`.
 * @template TPageParam - The type of the parameter passed to `queryFn` to fetch a given page.
 */
export type DefinedInitialDataInfiniteOptions<
  TQueryFnData,
  TError = DefaultError,
  // should we handle page param correctly
  TData = InfiniteData<TQueryFnData>,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
> = Accessor<
  InfiniteQueryOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam> & {
    initialData:
      | NonUndefinedGuard<InfiniteData<TQueryFnData, TPageParam>>
      | (() => NonUndefinedGuard<InfiniteData<TQueryFnData, TPageParam>>)
  }
>







// ---- useQueries.ts

// This defines the `UseQueryOptions` that are accepted in `QueriesOptions` & `GetOptions`.
// `placeholderData` function does not have a parameter
export type UseQueryOptionsForUseQueries<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
> = OmitKeyof<
  QueryOptions<TQueryFnData, TError, TData, TQueryKey>,
  'placeholderData'
> & {
  placeholderData?: TQueryFnData | QueriesPlaceholderDataFunction<TQueryFnData>
  /**
   * @deprecated The `suspense` option has been removed. Suspense is the
   * model: each result's `data` is an async read that suspends into the
   * nearest `<Loading>` boundary while its first fetch is in flight, same
   * as `useQuery`. Setting `suspense` is a no-op.
   */
  suspense?: boolean
}

// Avoid TS depth-limit error in case of large array literal
type MAXIMUM_DEPTH = 20

// Widen the type of the symbol to enable type inference even if skipToken is not immutable.
type SkipTokenForUseQueries = symbol

export type GetOptions<T> =
  // Part 1: responsible for applying explicit type parameter to function arguments, if object { queryFnData: TQueryFnData, error: TError, data: TData }
  T extends {
    queryFnData: infer TQueryFnData
    error?: infer TError
    data: infer TData
  }
    ? UseQueryOptionsForUseQueries<TQueryFnData, TError, TData>
    : T extends { queryFnData: infer TQueryFnData; error?: infer TError }
      ? UseQueryOptionsForUseQueries<TQueryFnData, TError>
      : T extends { data: infer TData; error?: infer TError }
        ? UseQueryOptionsForUseQueries<unknown, TError, TData>
        : // Part 2: responsible for applying explicit type parameter to function arguments, if tuple [TQueryFnData, TError, TData]
          T extends [infer TQueryFnData, infer TError, infer TData]
          ? UseQueryOptionsForUseQueries<TQueryFnData, TError, TData>
          : T extends [infer TQueryFnData, infer TError]
            ? UseQueryOptionsForUseQueries<TQueryFnData, TError>
            : T extends [infer TQueryFnData]
              ? UseQueryOptionsForUseQueries<TQueryFnData>
              : // Part 3: responsible for inferring and enforcing type if no explicit parameter was provided
                T extends {
                    queryFn?:
                      | QueryFunction<infer TQueryFnData, infer TQueryKey>
                      | SkipTokenForUseQueries
                    select?: (data: any) => infer TData
                    throwOnError?: ThrowOnError<any, infer TError, any, any>
                  }
                ? UseQueryOptionsForUseQueries<
                    TQueryFnData,
                    unknown extends TError ? DefaultError : TError,
                    unknown extends TData ? TQueryFnData : TData,
                    TQueryKey
                  >
                : // Fallback
                  UseQueryOptionsForUseQueries

export type GetResults<T> =
  // Part 1: responsible for mapping explicit type parameter to function result, if object
  T extends { queryFnData: any; error?: infer TError; data: infer TData }
    ? UseQueryResult<TData, TError>
    : T extends { queryFnData: infer TQueryFnData; error?: infer TError }
      ? UseQueryResult<TQueryFnData, TError>
      : T extends { data: infer TData; error?: infer TError }
        ? UseQueryResult<TData, TError>
        : // Part 2: responsible for mapping explicit type parameter to function result, if tuple
          T extends [any, infer TError, infer TData]
          ? UseQueryResult<TData, TError>
          : T extends [infer TQueryFnData, infer TError]
            ? UseQueryResult<TQueryFnData, TError>
            : T extends [infer TQueryFnData]
              ? UseQueryResult<TQueryFnData>
              : // Part 3: responsible for mapping inferred type to results, if no explicit parameter was provided
                T extends {
                    queryFn?:
                      | QueryFunction<infer TQueryFnData, any>
                      | SkipTokenForUseQueries
                    select?: (data: any) => infer TData
                    throwOnError?: ThrowOnError<any, infer TError, any, any>
                  }
                ? UseQueryResult<
                    unknown extends TData ? TQueryFnData : TData,
                    unknown extends TError ? DefaultError : TError
                  >
                : // Fallback
                  UseQueryResult

/**
 * QueriesOptions reducer recursively snapshots function arguments to infer/enforce type param
 */
export type QueriesOptions<
  T extends Array<any>,
  TResult extends Array<any> = [],
  TDepth extends ReadonlyArray<number> = [],
> = TDepth['length'] extends MAXIMUM_DEPTH
  ? Array<UseQueryOptionsForUseQueries>
  : T extends []
    ? []
    : T extends [infer Head]
      ? [...TResult, GetOptions<Head>]
      : T extends [infer Head, ...infer Tail]
        ? QueriesOptions<
            [...Tail],
            [...TResult, GetOptions<Head>],
            [...TDepth, 1]
          >
        : ReadonlyArray<unknown> extends T
          ? T
          : // If T is *some* array but we couldn't assign unknown[] to it, then it must hold some known/homogeneous type!
            // use this to infer the param types in the case of Array.map() argument
            T extends Array<
                UseQueryOptionsForUseQueries<
                  infer TQueryFnData,
                  infer TError,
                  infer TData,
                  infer TQueryKey
                >
              >
            ? Array<
                UseQueryOptionsForUseQueries<
                  TQueryFnData,
                  TError,
                  TData,
                  TQueryKey
                >
              >
            : // Fallback
              Array<UseQueryOptionsForUseQueries>

/**
 * QueriesResults reducer recursively maps type param to results
 */
export type QueriesResults<
  T extends Array<any>,
  TResult extends Array<any> = [],
  TDepth extends ReadonlyArray<number> = [],
> = TDepth['length'] extends MAXIMUM_DEPTH
  ? Array<UseQueryResult>
  : T extends []
    ? []
    : T extends [infer Head]
      ? [...TResult, GetResults<Head>]
      : T extends [infer Head, ...infer Tail]
        ? QueriesResults<
            [...Tail],
            [...TResult, GetResults<Head>],
            [...TDepth, 1]
          >
        : { [K in keyof T]: GetResults<T[K]> }

// ---- useMutationState.ts

export type MutationTypeFromResult<TResult> = [TResult] extends [
  MutationState<
    infer TData,
    infer TError,
    infer TVariables,
    infer TOnMutateResult
  >,
]
  ? Mutation<TData, TError, TVariables, TOnMutateResult>
  : Mutation

export type MutationStateOptions<
  TResult = MutationState,
  TMutation extends Mutation<any, any, any, any> =
    MutationTypeFromResult<TResult>,
> = {
  filters?: MutationFilters
  select?: (mutation: TMutation) => TResult
}

/**
 * Collects the mutations in the cache that match `options.filters`, mapped with `options.select`
 * (or to their state, by default).
 * @param mutationCache - The mutation cache to read.
 * @param options - The `filters` to match and the `select` function to map each mutation with.
 * @returns The selected value of every matching mutation.
 */


/**
 * `useMutationState` is a primitive that gives you access to all mutations in the `MutationCache`. You can pass
 * `filters` ({@link MutationFilters}) to narrow down your mutations, and `select` to transform the mutation
 * state.
 * @param options - An accessor returning the `filters` to narrow down matched mutations, and an optional
 * `select` to transform the mutation state.
 * @param queryClient - An accessor for a custom `QueryClient`. Otherwise, the one from the nearest context
 * will be used.
 * @returns An accessor for an array of whatever `select` returns for each matching mutation.
 * @example
 * Get all variables of all running mutations:
 * ```tsx
 * import { useMutationState } from '@tanstack/solid-query'
 *
 * function PendingPosts() {
 *   const pendingVariables = useMutationState(() => ({
 *     filters: { status: 'pending' },
 *     select: (mutation) => mutation.state.variables,
 *   }))
 *
 *   return <>{pendingVariables().length} posts saving...</>
 * }
 * ```
 * @example
 * Get all data for specific mutations via the `mutationKey`:
 * ```tsx
 * import { useMutation, useMutationState } from '@tanstack/solid-query'
 *
 * const mutationKey = ['posts']
 *
 * function Posts() {
 *   // Some mutation that we want to get the state for
 *   const createPostsMutation = useMutation(() => ({
 *     mutationKey,
 *     mutationFn: createPosts,
 *   }))
 *
 *   const savedPosts = useMutationState(() => ({
 *     // this mutation key needs to match the mutation key of the given mutation (see above)
 *     filters: { mutationKey, status: 'success' },
 *     select: (mutation) => mutation.state.data,
 *   }))
 *
 *   return (
 *     <button onClick={() => createPostsMutation.mutate(['New Post'])}>
 *       Create post ({savedPosts().length} saved so far)
 *     </button>
 *   )
 * }
 * ```
 * @example
 * Access the latest successful mutation data via the `mutationKey`. Each invocation of `mutate` adds a new
 * entry to the mutation cache for `gcTime` milliseconds — with the `status: 'success'` filter below, check the
 * last item that `useMutationState` returns to get the latest successful invocation:
 * ```tsx
 * import { useMutationState } from '@tanstack/solid-query'
 *
 * function LatestPost() {
 *   const savedPosts = useMutationState(() => ({
 *     filters: { mutationKey: ['posts'], status: 'success' },
 *     select: (mutation) => mutation.state.data,
 *   }))
 *
 *   const latestPost = () => savedPosts()[savedPosts().length - 1]
 *
 *   return <span>{latestPost()?.title}</span>
 * }
 * ```
 */


// ---- QueryClientProvider.tsx
export type QueryClientProviderProps = {
  /** **Required.** The `QueryClient` instance to provide. */
  client: QueryClient
  /** The components that get access to the provided `QueryClient`. */
  children?: JSX.Element
}
