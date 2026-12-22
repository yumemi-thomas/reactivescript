import makeModule from "@rx-ports/solid-primitives/idle";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createIdleTimer = options => api.createIdleTimer(options)();
