import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
let n = 0;
const ask = queryFn => () => { const queryKey = ["k", ++n]; return [() => ({ queryKey, queryFn })]; };
export const providers = { queryClient: (children, s) => s.createComponent(QueryClientProvider, { client: new QueryClient({ defaultOptions: { queries: { retry: false } } }), get children() { return children(); } }) };
// the library's provider is declared in the same file (provides(queryClient)): it is mounted with a client of its own
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
export const probes = { QueryClientProvider: { props: () => ({ client: client() }) }, useQuery: { args: ask(async () => { await new Promise(r => setTimeout(r, 5)); return 1; }), fail: ask(async () => { throw new Error("down"); }) } };
