import makeModule from "@rx-ports/solid-primitives/bounds";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createElementBounds = (...args) => api.createElementBounds(...args)();
export const getElementBounds = api.getElementBounds();
