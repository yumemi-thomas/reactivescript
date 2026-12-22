import makeModule from "@rx-ports/solid-primitives/marker";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createMarker = (...args) => api.createMarker(...args)();
export const makeSearchRegex = api.makeSearchRegex();
