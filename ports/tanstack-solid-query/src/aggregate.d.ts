import type { Mutation, MutationFilters, MutationState, QueryClient, QueryFilters } from "@tanstack/query-core";
export declare function fetchingCount(client: () => QueryClient, filters?: () => Omit<QueryFilters, "fetchStatus"> | undefined): () => number;
export declare function mutatingCount(client: () => QueryClient, filters?: () => Omit<MutationFilters, "status"> | undefined): () => number;
export declare function mutationStates<TResult = MutationState, TMutation extends Mutation<any, any, any, any> = Mutation<any, any, any, any>>(client: () => QueryClient, options: () => { filters?: MutationFilters; select?: (mutation: TMutation) => TResult } | undefined): () => TResult[];
