import makeModule from "@rx-ports/solid-primitives/orientation";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const makeOrientation = (...args) => api.makeOrientation(...args)();
export const createOrientation = () => api.createOrientation()();
