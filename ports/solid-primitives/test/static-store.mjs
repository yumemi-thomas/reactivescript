import makeModule from "@rx-ports/solid-primitives/static-store";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createStaticStore = (...args) => api.createStaticStore(...args)();
export const createHydratableStaticStore = (...args) => api.createHydratableStaticStore(...args)();
export const createDerivedStaticStore = (...args) => api.createDerivedStaticStore(...args)();
