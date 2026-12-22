import makeModule from "@rx-ports/solid-primitives/geolocation";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { createDistance, createWithinRadius } = api;
export const makeGeolocation = (...args) => api.makeGeolocation(...args)();
export const makeGeolocationWatcher = (...args) => api.makeGeolocationWatcher(...args)();
export const createGeolocation = (...args) => api.createGeolocation(...args)();
export const createGeolocationWatcher = (...args) => api.createGeolocationWatcher(...args)();
