import makeModule from "@rx-ports/solid-primitives/selection";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createSelection = (...args) => api.createSelection(...args)();
export const getTextNodes = api.getTextNodes;
