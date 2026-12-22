// The app's Query client, one per mount. The class comes from the caller (the Query port's `QueryClient`, an export of
// a compiled RX module, which a JS module reaches through the runtime's `functions(lib)` rather than by name); RX has no
// `new` expression in this checkout.
export function makeClient(QueryClient) {
  return new QueryClient({ defaultOptions: { queries: { staleTime: 60000, retry: false } } });
}
