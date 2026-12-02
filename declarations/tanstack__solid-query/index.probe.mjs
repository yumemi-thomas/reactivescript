// rx-verify's probe for @rx-types/tanstack__solid-query (09 MO-15c), after the benchmark's query-mutation probe: a client
// of its own for the provider, a query that answers and one that fails.
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
let n = 0;
const ask = queryFn => () => { const queryKey = ["k", ++n]; return [() => ({ queryKey, queryFn })]; };
export const providers = { queryClient: (children, s) => s.createComponent(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }), get children() { return children(); } }) };
// the library's provider is declared in the same file (provides(queryClient)): it is mounted with a client of its own
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
export const probes = { QueryClientProvider: { props: () => ({ client: client() }) }, useQuery: { args: ask(async () => { await new Promise(r => setTimeout(r, 5)); return 1; }), fail: ask(async () => { throw new Error("down"); }) } };
// (09 MO-15c: the shared declaration's other hooks, and useMutation's onSuccess — called when the mutation settles, later)
probes.useInfiniteQuery = { args: () => { const queryKey = ["inf", ++n]; return [() => ({ queryKey, queryFn: async () => 1, initialPageParam: 0, getNextPageParam: () => undefined })]; } };
probes.useQueries = { args: () => [() => ({ queries: [{ queryKey: ["q", ++n], queryFn: async () => 1 }] })] };
// (2026-12-02: useMutation reads its client when it mutates, not when it is made — so `run` mutates, and with no provider
// that fails, "No QueryClient set": uses(queryClient); under the provider its callbacks are run, once answering, for
// onSuccess and onSettled, once failing, for onError)
let failing = false;
const mutation = () => [() => ({ mutationFn: async () => { await new Promise(r => setTimeout(r, 5)); if (failing) throw new Error("down"); return 1; }, onSuccess: () => {}, onError: () => {}, onSettled: () => {} })];
probes.useMutation = { args: mutation, run: async m => { failing = false; await m.mutate(undefined); }, act: async m => { failing = false; await m.mutate(undefined); failing = true; await m.mutate(undefined).catch(() => {}); } };
