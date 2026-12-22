import makeModule from "@rx-ports/solid-primitives/sse/worker";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const makeSSEWorker = (...args) => api.makeSSEWorker(...args)();
