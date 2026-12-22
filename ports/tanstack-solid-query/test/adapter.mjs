// Test-only adapter: the upstream suites import `..` (and individual source
// files); in the rx run each of those files re-exports this module. It
// unwraps the built package's module factory ABI and nothing else: no
// original implementation is imported. RX factories answer an accessor of
// their result; exported values are accessors of the value.
import make from "@rx-ports/tanstack-solid-query";
import { createApp } from "@reactivescript/runtime";

const api = make(createApp({ root: null }));
const hook = name => (...args) => api[name](...args)();

export * from "@tanstack/query-core";
export const QueryClient = api.QueryClient();
export const QueryClientContext = api.QueryClientContext();
export const IsRestoringContext = api.IsRestoringContext();
export const FLIGHT_DATA_SOURCE = api.FLIGHT_DATA_SOURCE();
export const QueryClientProvider = api.QueryClientProvider;
export const useQueryClient = hook("useQueryClient");
export const useIsRestoring = api.useIsRestoring;
export const dehydrateSettled = api.dehydrateSettled();
export const queryOptions = api.queryOptions();
export const infiniteQueryOptions = api.infiniteQueryOptions();
export const mutationOptions = api.mutationOptions();
export const useQuery = hook("useQuery");
export const useInfiniteQuery = hook("useInfiniteQuery");
export const useQueries = hook("useQueries");
export const useMutation = hook("useMutation");
// A factory whose result is a reader answers that accessor itself.
export const useIsFetching = api.useIsFetching;
export const useIsMutating = api.useIsMutating;
export const useMutationState = api.useMutationState;
