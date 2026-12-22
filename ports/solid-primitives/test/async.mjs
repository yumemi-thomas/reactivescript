import makeModule from "@rx-ports/solid-primitives/async";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const fromStream = (...args) => api.fromStream(...args)();
export const fromJSONStream = (...args) => api.fromJSONStream(...args)();
export const makeAbortable = (...args) => api.makeAbortable(...args)();
export const createAbortable = (...args) => api.createAbortable(...args)();
export const makeRetrying = (...args) => api.makeRetrying(...args)();
// The aggregate itself is reactive. Let the consumer choose when to read it.
export const createAggregated = api.createAggregated;
