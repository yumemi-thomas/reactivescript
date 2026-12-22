import makeModule from "@rx-ports/solid-primitives/fullscreen";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const makeFullscreen = (...args) => api.makeFullscreen(...args)();
export const createFullscreen = (...args) => api.createFullscreen(...args)();
export const fullscreen = (...args) => api.fullscreen(...args)();
