import makeModule from "@rx-ports/solid-primitives/map";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const ReactiveMap = api.ReactiveMap();
export const ReactiveWeakMap = api.ReactiveWeakMap();
export const createMap = (...args) => api.createMap(...args)();
export const createWeakMap = (...args) => api.createWeakMap(...args)();
