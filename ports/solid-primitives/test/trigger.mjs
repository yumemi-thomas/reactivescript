import makeModule from "@rx-ports/solid-primitives/trigger";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createTrigger = (...args) => api.createTrigger(...args)();
export const createTriggerCache = (...args) => api.createTriggerCache(...args)();
export const TriggerCache = api.TriggerCache();
