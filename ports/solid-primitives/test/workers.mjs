import makeModule from "@rx-ports/solid-primitives/workers";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createReactiveWorker = (...args) => api.createReactiveWorker(...args)();
export const createWorker = (...args) => api.createWorker(...args)();
export const createWorkerPool = (...args) => api.createWorkerPool(...args)();
export const createWorkerQuery = (...args) => api.createWorkerQuery(...args)();
