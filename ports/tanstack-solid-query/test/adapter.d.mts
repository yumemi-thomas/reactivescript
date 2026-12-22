// Types of the test-only adapter (adapter.mjs). Every value keeps the type the
// built package declares (dist/index.d.ts). The hooks are re-stated with the
// one change the module ABI makes: an RX `ref` parameter is an accessor in JS,
// and a factory that answers a bare reader answers `Accessor<T>`. The `Same`
// checks below fail this file if a re-stated signature drifts from the port's
// declared projection, so no type here is the adapter's own invention.
import type { Accessor } from "solid-js";
import type { DefaultError, InfiniteData, Mutation, MutationFilters, MutationState, QueryFilters, QueryKey } from "@tanstack/query-core";
import type { DefinedInitialDataInfiniteOptions, DefinedInitialDataOptions, DefinedUseInfiniteQueryResult, DefinedUseQueryResult, UndefinedInitialDataInfiniteOptions, UndefinedInitialDataOptions } from "../dist/types.js";
import type { GetOptions, InfiniteQueryOptions, MutationOptions, MutationStateOptions, MutationTypeFromResult, QueriesOptions, QueriesResults, QueryOptions, UseInfiniteQueryResult, UseMutationResult, UseQueryResult } from "../dist/types.js";
import type { QueryClient } from "../dist/client.js";
import type * as port from "../dist/index.js";

export * from "../dist/index.js";

// The port's overloads (OV-1), as upstream's.
type UseQuery = {
  <TQueryFnData = unknown, TError = DefaultError, TData = TQueryFnData, TQueryKey extends QueryKey = QueryKey>(options: ReturnType<DefinedInitialDataOptions<TQueryFnData, TError, TData, TQueryKey>>, queryClient?: QueryClient): DefinedUseQueryResult<TData, TError>;
  <TQueryFnData = unknown, TError = DefaultError, TData = TQueryFnData, TQueryKey extends QueryKey = QueryKey>(options: ReturnType<UndefinedInitialDataOptions<TQueryFnData, TError, TData, TQueryKey>>, queryClient?: QueryClient): UseQueryResult<TData, TError>;
};
type UseInfiniteQuery = {
  <TQueryFnData, TError = DefaultError, TData = InfiniteData<TQueryFnData>, TQueryKey extends QueryKey = QueryKey, TPageParam = unknown>(options: ReturnType<DefinedInitialDataInfiniteOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam>>, queryClient?: QueryClient): DefinedUseInfiniteQueryResult<TData, TError>;
  <TQueryFnData, TError = DefaultError, TData = InfiniteData<TQueryFnData>, TQueryKey extends QueryKey = QueryKey, TPageParam = unknown>(options: ReturnType<UndefinedInitialDataInfiniteOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam>>, queryClient?: QueryClient): UseInfiniteQueryResult<TData, TError>;
};
type UseMutation = <TData = unknown, TError = DefaultError, TVariables = void, TOnMutateResult = unknown>(options: MutationOptions<TData, TError, TVariables, TOnMutateResult>, queryClient?: QueryClient) => UseMutationResult<TData, TError, TVariables, TOnMutateResult>;
type QueriesInput<T extends Array<any>, TCombinedResult> = { queries: readonly [...QueriesOptions<T>] | readonly [...{ [K in keyof T]: GetOptions<T[K]> }]; combine?: (result: QueriesResults<T>) => TCombinedResult };
type UseQueries = <T extends Array<any>, TCombinedResult = QueriesResults<T>>(queriesOptions: QueriesInput<T, TCombinedResult>, queryClient?: QueryClient) => TCombinedResult;
type UseIsFetching = (filters?: Omit<QueryFilters, "fetchStatus">, queryClient?: QueryClient) => number;
type UseIsMutating = (filters?: Omit<MutationFilters, "status">, queryClient?: QueryClient) => number;
type UseMutationState = <TResult = MutationState, TMutation extends Mutation<any, any, any, any> = MutationTypeFromResult<TResult>>(options?: MutationStateOptions<TResult, TMutation>, queryClient?: QueryClient) => Array<TResult>;

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
export type __AdapterMatchesPort = [
  Assert<Same<typeof port.useQuery, UseQuery>>,
  Assert<Same<typeof port.useInfiniteQuery, UseInfiniteQuery>>,
  Assert<Same<typeof port.useMutation, UseMutation>>,
  Assert<Same<typeof port.useQueries, UseQueries>>,
  Assert<Same<typeof port.useIsFetching, UseIsFetching>>,
  Assert<Same<typeof port.useIsMutating, UseIsMutating>>,
  Assert<Same<typeof port.useMutationState, UseMutationState>>,
];

export declare function useQuery<TQueryFnData = unknown, TError = DefaultError, TData = TQueryFnData, TQueryKey extends QueryKey = QueryKey>(options: DefinedInitialDataOptions<TQueryFnData, TError, TData, TQueryKey>, queryClient?: Accessor<QueryClient>): DefinedUseQueryResult<TData, TError>;
export declare function useQuery<TQueryFnData = unknown, TError = DefaultError, TData = TQueryFnData, TQueryKey extends QueryKey = QueryKey>(options: UndefinedInitialDataOptions<TQueryFnData, TError, TData, TQueryKey>, queryClient?: Accessor<QueryClient>): UseQueryResult<TData, TError>;
export declare function useInfiniteQuery<TQueryFnData, TError = DefaultError, TData = InfiniteData<TQueryFnData>, TQueryKey extends QueryKey = QueryKey, TPageParam = unknown>(options: DefinedInitialDataInfiniteOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam>, queryClient?: Accessor<QueryClient>): DefinedUseInfiniteQueryResult<TData, TError>;
export declare function useInfiniteQuery<TQueryFnData, TError = DefaultError, TData = InfiniteData<TQueryFnData>, TQueryKey extends QueryKey = QueryKey, TPageParam = unknown>(options: UndefinedInitialDataInfiniteOptions<TQueryFnData, TError, TData, TQueryKey, TPageParam>, queryClient?: Accessor<QueryClient>): UseInfiniteQueryResult<TData, TError>;
export declare function useMutation<TData = unknown, TError = DefaultError, TVariables = void, TOnMutateResult = unknown>(options: Accessor<MutationOptions<TData, TError, TVariables, TOnMutateResult>>, queryClient?: Accessor<QueryClient>): UseMutationResult<TData, TError, TVariables, TOnMutateResult>;
export declare function useQueries<T extends Array<any>, TCombinedResult = QueriesResults<T>>(queriesOptions: Accessor<QueriesInput<T, TCombinedResult>>, queryClient?: Accessor<QueryClient>): TCombinedResult;
export declare function useIsFetching(filters?: Accessor<Omit<QueryFilters, "fetchStatus">>, queryClient?: Accessor<QueryClient>): Accessor<number>;
export declare function useIsMutating(filters?: Accessor<Omit<MutationFilters, "status">>, queryClient?: Accessor<QueryClient>): Accessor<number>;
export declare function useMutationState<TResult = MutationState, TMutation extends Mutation<any, any, any, any> = MutationTypeFromResult<TResult>>(options?: Accessor<MutationStateOptions<TResult, TMutation>>, queryClient?: Accessor<QueryClient>): Accessor<Array<TResult>>;
