import makeModule from "@rx-ports/solid-primitives/broadcast-channel";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const makeBroadcastChannel = (...args) => api.makeBroadcastChannel(...args)();
export const createBroadcastChannel = (...args) => api.createBroadcastChannel(...args)();
