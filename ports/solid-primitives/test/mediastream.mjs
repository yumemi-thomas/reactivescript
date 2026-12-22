import makeModule from "@rx-ports/solid-primitives/mediastream";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createAmplitudeFromStream = (...args) => api.createAmplitudeFromStream(...args)();
export const createAmplitudeStream = (...args) => api.createAmplitudeStream(...args)();
export const createMediaPermissionRequest = api.createMediaPermissionRequest();
export const createScreen = (...args) => api.createScreen(...args)();
export const createStream = (...args) => api.createStream(...args)();
