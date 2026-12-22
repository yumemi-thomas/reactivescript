import makeModule from "@rx-ports/solid-primitives/context";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const ContextConsumer = api.ContextConsumer();
export const MultiProvider = api.MultiProvider();
export const createContextProvider = (...args) => api.createContextProvider(...args)();
export const createLayeredContext = (...args) => api.createLayeredContext(...args)();
export const createOptionalContextProvider = (...args) => api.createOptionalContextProvider(...args)();
