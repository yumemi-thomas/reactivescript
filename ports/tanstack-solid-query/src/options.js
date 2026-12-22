// The option helpers are the identity at run time (upstream queryOptions.ts,
// infiniteQueryOptions.ts and mutationOptions.ts); options.d.ts types them.
export const queryOptions = options => options;
export const infiniteQueryOptions = options => options;
export const mutationOptions = options => options;
