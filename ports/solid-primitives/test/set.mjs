import makeModule from "@rx-ports/solid-primitives/set";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { union, intersection, difference, symmetricDifference, readonlySet } = api;
export const createSet = (...args) => api.createSet(...args)();
export const createWeakSet = (...args) => api.createWeakSet(...args)();
export const ReactiveSet = api.ReactiveSet();
export const ReactiveWeakSet = api.ReactiveWeakSet();
