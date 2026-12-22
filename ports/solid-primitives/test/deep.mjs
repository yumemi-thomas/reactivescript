import makeModule from "@rx-ports/solid-primitives/deep";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const captureStoreUpdates = (...args) => api.captureStoreUpdates(...args)();
export const deepTrack = api.deepTrack();
export const trackDeep = api.trackDeep();
export const trackStore = api.trackStore();
